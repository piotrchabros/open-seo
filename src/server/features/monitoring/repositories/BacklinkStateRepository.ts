import { and, desc, eq, gte, inArray, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { executeInBatches } from "@/db/runBatch";
import {
  backlinkChanges,
  monitoredBacklinkDomains,
  monitoredBacklinks,
} from "@/db/schema";
import { canonicalUrlKey } from "@/server/lib/audit/url-utils";
import type { BacklinkChangeKind } from "@/types/schemas/monitoring";
import type { ChangeInfo, DomainInfo } from "@/shared/monitoring/evaluate";

const CHANGE_WINDOW_DAYS = 30;

/** Domain state and the last 30 days of changes, for backlink rules. */
async function evaluationState(projectId: string, now: string) {
  const since = new Date(
    Date.parse(now) - CHANGE_WINDOW_DAYS * 86_400_000,
  ).toISOString();
  const [domains, changes] = await Promise.all([
    db
      .select()
      .from(monitoredBacklinkDomains)
      .where(eq(monitoredBacklinkDomains.projectId, projectId)),
    db
      .select({
        change: backlinkChanges,
        domain: monitoredBacklinkDomains.domain,
        sourceUrl: monitoredBacklinks.sourceUrl,
        targetUrl: monitoredBacklinks.targetUrl,
        dofollow: monitoredBacklinks.dofollow,
      })
      .from(backlinkChanges)
      .leftJoin(
        monitoredBacklinkDomains,
        eq(monitoredBacklinkDomains.id, backlinkChanges.domainId),
      )
      .leftJoin(
        monitoredBacklinks,
        eq(monitoredBacklinks.id, backlinkChanges.backlinkId),
      )
      .where(
        and(
          eq(backlinkChanges.projectId, projectId),
          gte(backlinkChanges.detectedAt, since),
        ),
      )
      .limit(20_000),
  ]);
  // Excluded domains stay in the list: the evaluators drop them and their
  // changes by mark.
  const domainInfo: DomainInfo[] = domains.map((d) => ({
    id: d.id,
    domain: d.domain,
    mark: d.mark,
    rank: d.rank,
    lost: d.lostRunId !== null,
  }));
  const changeInfo: ChangeInfo[] = changes.map((c) => ({
    id: c.change.id,
    kind: c.change.kind,
    domainId: c.change.domainId,
    domain: c.domain,
    targetUrlKey: c.targetUrl ? canonicalUrlKey(c.targetUrl) : null,
    targetUrl: c.targetUrl,
    sourceUrl: c.sourceUrl,
    dofollow: c.dofollow,
    detectedAt: c.change.detectedAt,
  }));
  return { domains: domainInfo, changes: changeInfo };
}

type DomainRow = typeof monitoredBacklinkDomains.$inferSelect;
type LinkRow = typeof monitoredBacklinks.$inferSelect;
type ChangeRow = typeof backlinkChanges.$inferInsert;

async function getDomains(projectId: string): Promise<DomainRow[]> {
  return db
    .select()
    .from(monitoredBacklinkDomains)
    .where(eq(monitoredBacklinkDomains.projectId, projectId));
}

/** Watched and important domains, whose links every run fetches in full. */
async function getMarkedDomains(projectId: string) {
  return db
    .select({ backlinksCount: monitoredBacklinkDomains.backlinksCount })
    .from(monitoredBacklinkDomains)
    .where(
      and(
        eq(monitoredBacklinkDomains.projectId, projectId),
        inArray(monitoredBacklinkDomains.mark, ["watched", "important"]),
      ),
    );
}

async function getLinks(projectId: string): Promise<LinkRow[]> {
  return db
    .select()
    .from(monitoredBacklinks)
    .where(eq(monitoredBacklinks.projectId, projectId));
}

/** Writes one run's state in bounded batches (one row per statement). */
async function saveRunState(input: {
  domainInserts: (typeof monitoredBacklinkDomains.$inferInsert)[];
  domainUpdates: { id: string; patch: Partial<DomainRow> }[];
  linkInserts: (typeof monitoredBacklinks.$inferInsert)[];
  linkUpdates: { id: string; patch: Partial<LinkRow> }[];
  changes: ChangeRow[];
}) {
  await executeInBatches(input.domainInserts, (tx, row) =>
    tx.insert(monitoredBacklinkDomains).values(row).onConflictDoNothing(),
  );
  await executeInBatches(input.domainUpdates, (tx, { id, patch }) =>
    tx
      .update(monitoredBacklinkDomains)
      .set(patch)
      .where(eq(monitoredBacklinkDomains.id, id)),
  );
  await executeInBatches(input.linkInserts, (tx, row) =>
    tx.insert(monitoredBacklinks).values(row).onConflictDoNothing(),
  );
  await executeInBatches(input.linkUpdates, (tx, { id, patch }) =>
    tx
      .update(monitoredBacklinks)
      .set(patch)
      .where(eq(monitoredBacklinks.id, id)),
  );
  await executeInBatches(input.changes, (tx, row) =>
    tx.insert(backlinkChanges).values(row),
  );
}

/** Deletes a run's change rows, so a retried collect step starts clean. */
async function deleteRunChanges(projectId: string, runId: string) {
  await db
    .delete(backlinkChanges)
    .where(
      and(
        eq(backlinkChanges.projectId, projectId),
        eq(backlinkChanges.runId, runId),
      ),
    );
}

type BacklinkChangeFilter = {
  kinds?: BacklinkChangeKind[];
  domain?: string;
  targetUrl?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
};

/** Changes newest first; the cursor is `${detectedAt}|${id}`. */
async function listChanges(projectId: string, filters: BacklinkChangeFilter) {
  const limit = filters.limit ?? 100;
  const [cursorAt, cursorId] = filters.cursor?.split("|") ?? [];
  const rows = await db
    .select({
      change: backlinkChanges,
      domain: monitoredBacklinkDomains.domain,
      mark: monitoredBacklinkDomains.mark,
      sourceUrl: monitoredBacklinks.sourceUrl,
      targetUrl: monitoredBacklinks.targetUrl,
      anchor: monitoredBacklinks.anchor,
      dofollow: monitoredBacklinks.dofollow,
    })
    .from(backlinkChanges)
    .leftJoin(
      monitoredBacklinkDomains,
      eq(monitoredBacklinkDomains.id, backlinkChanges.domainId),
    )
    .leftJoin(
      monitoredBacklinks,
      eq(monitoredBacklinks.id, backlinkChanges.backlinkId),
    )
    .where(
      and(
        eq(backlinkChanges.projectId, projectId),
        filters.kinds?.length
          ? inArray(backlinkChanges.kind, filters.kinds)
          : undefined,
        filters.domain
          ? eq(monitoredBacklinkDomains.domain, filters.domain)
          : undefined,
        filters.targetUrl
          ? eq(monitoredBacklinks.targetUrl, filters.targetUrl)
          : undefined,
        filters.from
          ? gte(backlinkChanges.detectedAt, filters.from)
          : undefined,
        filters.to ? lt(backlinkChanges.detectedAt, filters.to) : undefined,
        cursorAt && cursorId
          ? or(
              lt(backlinkChanges.detectedAt, cursorAt),
              and(
                eq(backlinkChanges.detectedAt, cursorAt),
                lt(backlinkChanges.id, cursorId),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(backlinkChanges.detectedAt), desc(backlinkChanges.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1)?.change;
  return {
    items: page.map((r) => ({
      id: r.change.id,
      kind: r.change.kind,
      detectedAt: r.change.detectedAt,
      oldValue: r.change.oldValue,
      newValue: r.change.newValue,
      domain: r.domain,
      mark: r.mark,
      sourceUrl: r.sourceUrl,
      targetUrl: r.targetUrl,
      anchor: r.anchor,
      dofollow: r.dofollow,
    })),
    nextCursor:
      rows.length > limit && last ? `${last.detectedAt}|${last.id}` : null,
  };
}

export const BacklinkStateRepository = {
  evaluationState,
  getDomains,
  getMarkedDomains,
  getLinks,
  saveRunState,
  deleteRunChanges,
  listChanges,
};
