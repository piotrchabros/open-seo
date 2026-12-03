import { and, eq, inArray, sql } from "drizzle-orm";
import { chunk, groupBy, sortBy, uniqueBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  citedPageCompetitors,
  citedPages,
  projectCompetitors,
} from "@/db/schema";
import type {
  CitedPageClass,
  CitedPageCheckStatus,
} from "@/types/schemas/growthActions";

// 12 binds a row keeps a statement under D1's 100.
const PAGES_PER_INSERT = 8;
const INSERTS_PER_BATCH = 25;
// 3 binds a row.
const COMPETITORS_PER_INSERT = 30;

type ClassifiedPage = {
  urlKey: string;
  url: string;
  domain: string;
  title: string | null;
  class: CitedPageClass;
  ruleKey: string | null;
};

/** A page check's verdict; competitors apply to `checked` only. */
export type CitedPageCheckResult = {
  status: Exclude<CitedPageCheckStatus, "unchecked">;
  brandPresent: boolean | null;
  error: string | null;
  /** A rule class the page's content confirmed; ignored for a user's class. */
  confirmed: { class: CitedPageClass; ruleKey: string } | null;
  competitors: { domain: string; name: string }[];
};

const c = citedPages;

/**
 * Inserts new pages. A stored page changes only while its class is a rule's
 * and the rule has a new answer; a confirmed class never falls back to
 * unknown, and a user's class is safe under a race.
 */
async function upsertClassified(
  projectId: string,
  rows: ClassifiedPage[],
  now: string,
): Promise<void> {
  const sorted = sortBy(rows, (row) => row.urlKey);
  const statements = chunk(sorted, PAGES_PER_INSERT);
  for (const part of chunk(statements, INSERTS_PER_BATCH)) {
    await runBatch((tx) =>
      part.map((group) =>
        tx
          .insert(c)
          .values(
            group.map((row) => ({
              id: crypto.randomUUID(),
              projectId,
              urlKey: row.urlKey,
              url: row.url,
              domain: row.domain,
              title: row.title,
              class: row.class,
              classSource: "rule" as const,
              ruleKey: row.ruleKey,
              checkStatus: "unchecked" as const,
              createdAt: now,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [c.projectId, c.urlKey],
            set: {
              class: sql`excluded.class`,
              ruleKey: sql`excluded.rule_key`,
              updatedAt: sql`excluded.updated_at`,
            },
            setWhere: sql`${c.classSource} = 'rule'
              and (${c.class} <> excluded.class
                or (${c.class} = 'unknown'
                  and coalesce(${c.ruleKey}, '') <> coalesce(excluded.rule_key, '')))
              and not (excluded.class = 'unknown' and ${c.class} in ('listicle', 'directory'))`,
          }),
      ),
    );
  }
}

/** Every stored page of the project with the competitors its check found; a removed competitor stops counting. */
async function listPages(projectId: string) {
  const pages = await db.select().from(c).where(eq(c.projectId, projectId));
  const named = await db
    .select({
      citedPageId: citedPageCompetitors.citedPageId,
      domain: citedPageCompetitors.domain,
      name: citedPageCompetitors.name,
    })
    .from(citedPageCompetitors)
    .innerJoin(c, eq(c.id, citedPageCompetitors.citedPageId))
    .innerJoin(
      projectCompetitors,
      and(
        eq(projectCompetitors.projectId, c.projectId),
        eq(projectCompetitors.domain, citedPageCompetitors.domain),
      ),
    )
    .where(eq(c.projectId, projectId));
  const byPage = groupBy(named, (row) => row.citedPageId);
  return pages.map((page) => ({
    ...page,
    competitors: (byPage[page.id] ?? []).map(({ domain, name }) => ({
      domain,
      name,
    })),
  }));
}

/** Sets a user's class; the check and its competitors stay. Undefined when the page is not in the project. */
async function setClass(
  projectId: string,
  id: string,
  pageClass: CitedPageClass,
  now: string,
) {
  const [row] = await db
    .update(c)
    .set({ class: pageClass, classSource: "user", updatedAt: now })
    .where(and(eq(c.id, id), eq(c.projectId, projectId)))
    .returning();
  return row;
}

/** Writes one check. An unreadable page keeps its earlier competitors. */
async function saveCheck(input: {
  projectId: string;
  pageId: string;
  now: string;
  result: CitedPageCheckResult;
}): Promise<void> {
  const { projectId, pageId, now, result } = input;
  const competitors = uniqueBy(result.competitors, (row) => row.domain);
  await runBatch((tx) => [
    tx
      .update(c)
      .set({
        checkStatus: result.status,
        brandPresent: result.brandPresent,
        checkError: result.error,
        checkedAt: now,
        updatedAt: now,
      })
      .where(and(eq(c.id, pageId), eq(c.projectId, projectId))),
    // Apart from the check, so a user's class set meanwhile stays.
    ...(result.confirmed
      ? [
          tx
            .update(c)
            .set({
              class: result.confirmed.class,
              ruleKey: result.confirmed.ruleKey,
              updatedAt: now,
            })
            .where(
              and(
                eq(c.id, pageId),
                eq(c.projectId, projectId),
                eq(c.classSource, "rule"),
              ),
            ),
        ]
      : []),
    ...(result.status === "checked"
      ? [
          tx.delete(citedPageCompetitors).where(
            and(
              eq(citedPageCompetitors.citedPageId, pageId),
              inArray(
                citedPageCompetitors.citedPageId,
                tx
                  .select({ id: c.id })
                  .from(c)
                  .where(and(eq(c.id, pageId), eq(c.projectId, projectId))),
              ),
            ),
          ),
          ...chunk(competitors, COMPETITORS_PER_INSERT).map((part) =>
            tx
              .insert(citedPageCompetitors)
              .values(part.map((row) => ({ citedPageId: pageId, ...row })))
              .onConflictDoNothing(),
          ),
        ]
      : []),
  ]);
}

export const CitedPageRepository = {
  upsertClassified,
  listPages,
  setClass,
  saveCheck,
};
