import { and, desc, eq, inArray, lt, ne, or } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { containsText } from "@/db/containsText";
import { runBatch } from "@/db/runBatch";
import {
  schemaCheckPages,
  schemaChecks,
  schemaPageIssues,
  schemaPageTypes,
  schemaRecommendations,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type {
  SchemaCheckStatus,
  SchemaCheckView,
  SchemaHistoryPage,
  SchemaOverviewFilters,
  SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";

type PageRow = typeof schemaCheckPages.$inferSelect;
type RecommendationInsert = typeof schemaRecommendations.$inferInsert;

const checkIdsOfProject = (projectId: string) =>
  db
    .select({ id: schemaChecks.id })
    .from(schemaChecks)
    .where(eq(schemaChecks.projectId, projectId));

/** Inserts the check with its root page, so a check always has a row for the URL it was asked about. */
async function createCheck(
  check: typeof schemaChecks.$inferInsert,
  rootPage: Omit<PageRow, "checkId">,
) {
  await runBatch((tx) => [
    tx.insert(schemaChecks).values(check),
    tx.insert(schemaCheckPages).values({ ...rootPage, checkId: check.id }),
  ]);
}

/** Moves a queued check to running; null when it is missing or already started. */
async function markRunning(projectId: string, checkId: string) {
  const [check] = await db
    .update(schemaChecks)
    .set({ status: "running" })
    .where(
      and(
        eq(schemaChecks.id, checkId),
        eq(schemaChecks.projectId, projectId),
        eq(schemaChecks.status, "queued"),
      ),
    )
    .returning({
      mode: schemaChecks.mode,
      rootUrl: schemaChecks.rootUrl,
      domain: schemaChecks.domain,
      createdAt: schemaChecks.createdAt,
    });
  return check ?? null;
}

async function completeCheck(
  projectId: string,
  checkId: string,
  input: { status: SchemaCheckStatus; completedAt: string },
) {
  await db
    .update(schemaChecks)
    .set(input)
    .where(
      and(eq(schemaChecks.id, checkId), eq(schemaChecks.projectId, projectId)),
    );
}

async function assertOwned(projectId: string, checkId: string) {
  const [owned] = await db
    .select({ id: schemaChecks.id })
    .from(schemaChecks)
    .where(
      and(eq(schemaChecks.id, checkId), eq(schemaChecks.projectId, projectId)),
    )
    .limit(1);
  if (!owned)
    throw new AppError("NOT_FOUND", "Schema check not found in this project.");
}

/** Writes a page with its types and issues atomically, replacing an earlier attempt; NOT_FOUND when the check is not this project's. */
async function savePage(
  projectId: string,
  checkId: string,
  page: SchemaHistoryPage,
) {
  await assertOwned(projectId, checkId);
  await runBatch((tx) => [
    tx.delete(schemaPageIssues).where(eq(schemaPageIssues.pageId, page.id)),
    tx.delete(schemaPageTypes).where(eq(schemaPageTypes.pageId, page.id)),
    tx
      .delete(schemaCheckPages)
      .where(
        and(
          eq(schemaCheckPages.id, page.id),
          eq(schemaCheckPages.checkId, checkId),
        ),
      ),
    tx.insert(schemaCheckPages).values({
      id: page.id,
      checkId,
      url: page.url,
      status: page.status,
      error: page.error,
    }),
    // 2 bound parameters per row, 50 rows: within D1's 100 limit.
    ...chunk(page.types, 50).map((types) =>
      tx
        .insert(schemaPageTypes)
        .values(types.map((type) => ({ pageId: page.id, type }))),
    ),
    // 5 bound parameters per row, 20 rows: within D1's 100 limit.
    ...chunk(page.issues, 20).map((issues) =>
      tx.insert(schemaPageIssues).values(
        issues.map((issue) => ({
          ...issue,
          id: crypto.randomUUID(),
          pageId: page.id,
        })),
      ),
    ),
  ]);
}

/** Replaces the check's pending pages, except the root one, with the discovered ones; NOT_FOUND when the check is not this project's. */
async function replacePendingPages(
  projectId: string,
  checkId: string,
  keepId: string,
  pages: { id: string; url: string }[],
) {
  await assertOwned(projectId, checkId);
  await runBatch((tx) => [
    tx
      .delete(schemaCheckPages)
      .where(
        and(
          eq(schemaCheckPages.checkId, checkId),
          eq(schemaCheckPages.status, "pending"),
          ne(schemaCheckPages.id, keepId),
        ),
      ),
    // 5 bound parameters per row, 20 rows: within D1's 100 limit.
    ...chunk(pages, 20).map((rows) =>
      tx.insert(schemaCheckPages).values(
        rows.map((row) => ({
          ...row,
          checkId,
          status: "pending" as const,
          error: null,
        })),
      ),
    ),
  ]);
}

async function deletePages(
  projectId: string,
  checkId: string,
  pageIds: string[],
) {
  // Bound parameters per statement are capped at 100 on D1.
  for (const ids of chunk(pageIds, 50)) {
    await db
      .delete(schemaCheckPages)
      .where(
        and(
          eq(schemaCheckPages.checkId, checkId),
          inArray(schemaCheckPages.checkId, checkIdsOfProject(projectId)),
          inArray(schemaCheckPages.id, ids),
        ),
      );
  }
}

/** Marks the check's pending pages unreachable and returns their ids. */
async function failPendingPages(
  projectId: string,
  checkId: string,
  error: string,
): Promise<string[]> {
  const rows = await db
    .update(schemaCheckPages)
    .set({ status: "unreachable", error })
    .where(
      and(
        eq(schemaCheckPages.checkId, checkId),
        inArray(schemaCheckPages.checkId, checkIdsOfProject(projectId)),
        eq(schemaCheckPages.status, "pending"),
      ),
    )
    .returning({ id: schemaCheckPages.id });
  return rows.map((row) => row.id);
}

async function attachDetails(pages: PageRow[]): Promise<SchemaHistoryPage[]> {
  const types: { pageId: string; type: string }[] = [];
  const issues: (typeof schemaPageIssues.$inferSelect)[] = [];
  // Bound parameters per statement are capped at 100 on D1.
  for (const ids of chunk(
    pages.map((p) => p.id),
    50,
  )) {
    types.push(
      ...(await db
        .select()
        .from(schemaPageTypes)
        .where(inArray(schemaPageTypes.pageId, ids))),
    );
    issues.push(
      ...(await db
        .select()
        .from(schemaPageIssues)
        .where(inArray(schemaPageIssues.pageId, ids))),
    );
  }
  return pages.map((p) => ({
    id: p.id,
    url: p.url,
    status: p.status,
    error: p.error,
    types: types.filter((t) => t.pageId === p.id).map((t) => t.type),
    issues: issues
      .filter((i) => i.pageId === p.id)
      .map(({ type, property, severity }) => ({ type, property, severity })),
  }));
}

async function listPages(projectId: string, checkId: string) {
  const pages = await db
    .select()
    .from(schemaCheckPages)
    .where(
      and(
        eq(schemaCheckPages.checkId, checkId),
        inArray(schemaCheckPages.checkId, checkIdsOfProject(projectId)),
      ),
    )
    .orderBy(schemaCheckPages.url);
  return attachDetails(pages);
}

/**
 * Newest checks first, each with its pages, types and issues. A result or
 * type filter keeps only the matching pages and the checks that have one.
 */
async function listChecks(
  projectId: string,
  opts: SchemaOverviewFilters & {
    limit: number;
    cursor?: { createdAt: string; id: string };
  },
): Promise<SchemaCheckView[]> {
  const { cursor, result, type, url } = opts;
  const pageFilter = and(
    result === undefined ? undefined : eq(schemaCheckPages.status, result),
    url ? containsText(schemaCheckPages.url, url) : undefined,
    type === undefined
      ? undefined
      : inArray(
          schemaCheckPages.id,
          db
            .select({ id: schemaPageTypes.pageId })
            .from(schemaPageTypes)
            .where(eq(schemaPageTypes.type, type)),
        ),
  );
  const checks = await db
    .select()
    .from(schemaChecks)
    .where(
      and(
        eq(schemaChecks.projectId, projectId),
        pageFilter &&
          inArray(
            schemaChecks.id,
            db
              .select({ id: schemaCheckPages.checkId })
              .from(schemaCheckPages)
              .where(pageFilter),
          ),
        cursor &&
          or(
            lt(schemaChecks.createdAt, cursor.createdAt),
            and(
              eq(schemaChecks.createdAt, cursor.createdAt),
              lt(schemaChecks.id, cursor.id),
            ),
          ),
      ),
    )
    .orderBy(desc(schemaChecks.createdAt), desc(schemaChecks.id))
    .limit(opts.limit);
  if (checks.length === 0) return [];
  const checkIds = checks.map((c) => c.id);

  const rows = await db
    .select()
    .from(schemaCheckPages)
    .where(and(inArray(schemaCheckPages.checkId, checkIds), pageFilter))
    .orderBy(schemaCheckPages.url);
  const checkIdOf = new Map(rows.map((r) => [r.id, r.checkId]));
  const pages = await attachDetails(rows);
  return checks.map((check) => ({
    id: check.id,
    mode: check.mode,
    rootUrl: check.rootUrl,
    domain: check.domain,
    status: check.status,
    createdAt: check.createdAt,
    completedAt: check.completedAt,
    pages: pages.filter((p) => checkIdOf.get(p.id) === check.id),
  }));
}

/** Checks whose job has not settled them yet. */
async function listActiveChecks(projectId: string) {
  return db
    .select({ id: schemaChecks.id, createdAt: schemaChecks.createdAt })
    .from(schemaChecks)
    .where(
      and(
        eq(schemaChecks.projectId, projectId),
        inArray(schemaChecks.status, ["queued", "running"]),
      ),
    );
}

async function listRecommendations(projectId: string) {
  return db
    .select()
    .from(schemaRecommendations)
    .where(
      and(
        eq(schemaRecommendations.projectId, projectId),
        ne(schemaRecommendations.stage, "dismissed"),
      ),
    )
    .orderBy(desc(schemaRecommendations.updatedAt))
    .limit(200);
}

/** Every open and dismissed recommendation of the domain: one left out would be raised again. */
async function listUnresolved(projectId: string, domain: string) {
  const { id, stage, schemaType, pageUrl } = schemaRecommendations;
  return db
    .select({ id, stage, schemaType, pageUrl })
    .from(schemaRecommendations)
    .where(
      and(
        eq(schemaRecommendations.projectId, projectId),
        eq(schemaRecommendations.domain, domain),
        ne(stage, "resolved"),
      ),
    );
}

/** The recommendation with the root URL of the check that raised it. */
async function getRecommendation(projectId: string, id: string) {
  const [row] = await db
    .select({
      recommendation: schemaRecommendations,
      sourceRootUrl: schemaChecks.rootUrl,
    })
    .from(schemaRecommendations)
    .innerJoin(
      schemaChecks,
      eq(schemaChecks.id, schemaRecommendations.sourceCheckId),
    )
    .where(
      and(
        eq(schemaRecommendations.id, id),
        eq(schemaRecommendations.projectId, projectId),
      ),
    )
    .limit(1);
  return row
    ? { ...row.recommendation, sourceRootUrl: row.sourceRootUrl }
    : null;
}

/** Skips a row when an open recommendation for the same domain, type and page already exists. */
async function insertRecommendations(rows: RecommendationInsert[]) {
  // One row per statement keeps each under D1's bound-parameter cap. No
  // conflict target, so the partial expression index applies on both dialects.
  await runBatch((tx) =>
    rows.map((row) =>
      tx.insert(schemaRecommendations).values(row).onConflictDoNothing(),
    ),
  );
}

/** Moves a recommendation on only from one of the given stages; null when it is missing or in another stage. */
async function transitionRecommendation(
  projectId: string,
  id: string,
  from: readonly SchemaRecommendationStage[],
  patch: {
    stage: SchemaRecommendationStage;
    generatedMarkup?: string | null;
    deployedAt?: string | null;
    resolvedAt?: string | null;
  },
) {
  const [row] = await db
    .update(schemaRecommendations)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(schemaRecommendations.id, id),
        eq(schemaRecommendations.projectId, projectId),
        inArray(schemaRecommendations.stage, [...from]),
      ),
    )
    .returning();
  return row ?? null;
}

export const SchemaMarkupRepository = {
  createCheck,
  markRunning,
  completeCheck,
  savePage,
  replacePendingPages,
  deletePages,
  failPendingPages,
  listPages,
  listChecks,
  listActiveChecks,
  listRecommendations,
  listUnresolved,
  getRecommendation,
  insertRecommendations,
  transitionRecommendation,
};
