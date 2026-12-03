import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { containsText } from "@/db/containsText";
import { runBatch } from "@/db/runBatch";
import {
  projects,
  readinessAudits,
  readinessChecks,
  readinessResults,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type {
  ReadinessAuditStatus,
  ReadinessCheck,
  ReadinessCheckRow,
  ReadinessOutcome,
} from "@/types/schemas/readiness";

type AuditRow = typeof readinessAudits.$inferSelect;
type ResultRow = typeof readinessResults.$inferSelect;
type ResultWithChecks = ResultRow & { checks: ReadinessCheckRow[] };
type AuditStats = AuditRow & {
  urls: string[];
  passed: number;
  applicable: number;
  checkedCount: number;
  unreachableCount: number;
};

type SaveResultInput = {
  resultId: string;
  status: "checked" | "unreachable";
  error: string | null;
  readingAge: number | null;
  questionRatio: number | null;
  passed: number | null;
  applicable: number | null;
  checks: {
    check: ReadinessCheck;
    outcome: ReadinessOutcome;
    detail: string | null;
  }[];
};

const auditIdsOfProject = (projectId: string) =>
  db
    .select({ id: readinessAudits.id })
    .from(readinessAudits)
    .where(eq(readinessAudits.projectId, projectId));

/** One atomic batch: the audit and one result per URL, pending unless it can never be fetched. */
async function createAudit(
  audit: {
    id: string;
    projectId: string;
    createdBy: string;
    createdAt: string;
  },
  results: {
    id: string;
    url: string;
    status: "pending" | "unreachable";
    error: string | null;
  }[],
) {
  await runBatch((tx) => [
    tx.insert(readinessAudits).values({ ...audit, urlCount: results.length }),
    // 5 bound parameters per row, 20 rows a statement: D1's limit is 100.
    ...chunk(results, 20).map((rows) =>
      tx
        .insert(readinessResults)
        .values(rows.map((r) => ({ ...r, auditId: audit.id }))),
    ),
  ]);
}

/** Moves a queued audit to running; null when it is missing or already started. */
async function markRunning(projectId: string, auditId: string) {
  const [audit] = await db
    .update(readinessAudits)
    .set({ status: "running" })
    .where(
      and(
        eq(readinessAudits.id, auditId),
        eq(readinessAudits.projectId, projectId),
        eq(readinessAudits.status, "queued"),
      ),
    )
    .returning({ createdAt: readinessAudits.createdAt });
  if (!audit) return null;

  const [project] = await db
    .select({ languageCode: projects.languageCode })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const results = await db
    .select({
      id: readinessResults.id,
      url: readinessResults.url,
      status: readinessResults.status,
    })
    .from(readinessResults)
    .where(eq(readinessResults.auditId, auditId))
    .orderBy(readinessResults.url);
  return {
    createdAt: audit.createdAt,
    languageCode: project?.languageCode ?? "en",
    results,
  };
}

/** Replaces a result's checks atomically; NOT_FOUND when it is not this project's. */
async function saveResult(projectId: string, input: SaveResultInput) {
  const [owned] = await db
    .select({ id: readinessResults.id })
    .from(readinessResults)
    .where(
      and(
        eq(readinessResults.id, input.resultId),
        inArray(readinessResults.auditId, auditIdsOfProject(projectId)),
      ),
    )
    .limit(1);
  if (!owned)
    throw new AppError(
      "NOT_FOUND",
      "Readiness result not found in this project.",
    );

  await runBatch((tx) => [
    tx
      .update(readinessResults)
      .set({
        status: input.status,
        error: input.error,
        readingAge: input.readingAge,
        questionRatio: input.questionRatio,
        passed: input.passed,
        applicable: input.applicable,
      })
      .where(eq(readinessResults.id, input.resultId)),
    tx
      .delete(readinessChecks)
      .where(eq(readinessChecks.resultId, input.resultId)),
    // 4 bound parameters per row, 8 checks: under D1's 100 limit.
    ...(input.checks.length
      ? [
          tx
            .insert(readinessChecks)
            .values(
              input.checks.map((c) => ({ ...c, resultId: input.resultId })),
            ),
        ]
      : []),
  ]);
}

/** Marks every still-pending result unreachable and returns their ids. */
async function failPendingResults(
  projectId: string,
  auditId: string,
  error: string,
) {
  const rows = await db
    .update(readinessResults)
    .set({ status: "unreachable", error })
    .where(
      and(
        eq(readinessResults.auditId, auditId),
        eq(readinessResults.status, "pending"),
        inArray(readinessResults.auditId, auditIdsOfProject(projectId)),
      ),
    )
    .returning({ id: readinessResults.id });
  return rows.map((r) => r.id);
}

async function completeAudit(
  projectId: string,
  auditId: string,
  input: {
    status: ReadinessAuditStatus;
    completedAt: string;
    durationMs: number | null;
  },
) {
  await db
    .update(readinessAudits)
    .set(input)
    .where(
      and(
        eq(readinessAudits.id, auditId),
        eq(readinessAudits.projectId, projectId),
      ),
    );
}

async function attachChecks(results: ResultRow[]): Promise<ResultWithChecks[]> {
  const checks: (ReadinessCheckRow & { resultId: string })[] = [];
  // Bound parameters per statement are capped at 100 on D1.
  for (const ids of chunk(
    results.map((r) => r.id),
    50,
  )) {
    checks.push(
      ...(await db
        .select()
        .from(readinessChecks)
        .where(inArray(readinessChecks.resultId, ids))),
    );
  }
  return results.map((r) => ({
    ...r,
    checks: checks.filter((c) => c.resultId === r.id),
  }));
}

async function getAudit(projectId: string, auditId: string) {
  const [audit] = await db
    .select()
    .from(readinessAudits)
    .where(
      and(
        eq(readinessAudits.id, auditId),
        eq(readinessAudits.projectId, projectId),
      ),
    )
    .limit(1);
  if (!audit) return null;
  const results = await db
    .select()
    .from(readinessResults)
    .where(eq(readinessResults.auditId, auditId))
    .orderBy(readinessResults.url);
  return { audit, results: await attachChecks(results) };
}

async function getLatestAuditId(projectId: string) {
  const [row] = await db
    .select({ id: readinessAudits.id })
    .from(readinessAudits)
    .where(eq(readinessAudits.projectId, projectId))
    .orderBy(desc(readinessAudits.createdAt), desc(readinessAudits.id))
    .limit(1);
  return row?.id ?? null;
}

/** Queued and running audits, for the stale-run reconcile. */
async function listActiveAudits(projectId: string) {
  return db
    .select({ id: readinessAudits.id, createdAt: readinessAudits.createdAt })
    .from(readinessAudits)
    .where(
      and(
        eq(readinessAudits.projectId, projectId),
        inArray(readinessAudits.status, ["queued", "running"]),
      ),
    );
}

/** Newest first; the cursor is the last row of the previous page. */
async function listAudits(
  projectId: string,
  opts: {
    limit: number;
    cursor?: { createdAt: string; id: string };
    url?: string;
  },
) {
  const { cursor, url } = opts;
  const audits = await db
    .select()
    .from(readinessAudits)
    .where(
      and(
        eq(readinessAudits.projectId, projectId),
        url
          ? inArray(
              readinessAudits.id,
              db
                .select({ id: readinessResults.auditId })
                .from(readinessResults)
                .where(containsText(readinessResults.url, url)),
            )
          : undefined,
        cursor
          ? or(
              lt(readinessAudits.createdAt, cursor.createdAt),
              and(
                eq(readinessAudits.createdAt, cursor.createdAt),
                lt(readinessAudits.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(readinessAudits.createdAt), desc(readinessAudits.id))
    .limit(opts.limit);
  if (audits.length === 0) return [];

  const results = await db
    .select({
      auditId: readinessResults.auditId,
      url: readinessResults.url,
      status: readinessResults.status,
      passed: readinessResults.passed,
      applicable: readinessResults.applicable,
    })
    .from(readinessResults)
    .where(
      inArray(
        readinessResults.auditId,
        audits.map((a) => a.id),
      ),
    )
    .orderBy(readinessResults.url);

  return audits.map((audit): AuditStats => {
    const own = results.filter((r) => r.auditId === audit.id);
    const checked = own.filter((r) => r.status === "checked");
    return {
      ...audit,
      urls: own.map((r) => r.url),
      passed: checked.reduce((sum, r) => sum + (r.passed ?? 0), 0),
      applicable: checked.reduce((sum, r) => sum + (r.applicable ?? 0), 0),
      checkedCount: checked.length,
      unreachableCount: own.filter((r) => r.status === "unreachable").length,
    };
  });
}

/**
 * The newest checked result of each URL, newest audit first. The newest is
 * picked in SQL before the limit, so repeated audits cannot crowd out URLs.
 * `checkedAt` is when that audit finished, or started if it never finished.
 * The subquery selects one `id` only: Postgres rejects an ambiguous name.
 */
async function listLatestCheckedResults(projectId: string, limit = 500) {
  const ranked = db
    .select({
      resultId: readinessResults.id,
      checkedAt:
        sql<string>`coalesce(${readinessAudits.completedAt}, ${readinessAudits.createdAt})`.as(
          "checked_at",
        ),
      auditCreatedAt: readinessAudits.createdAt,
      n: sql<number>`row_number() over (partition by ${readinessResults.url} order by ${readinessAudits.createdAt} desc, ${readinessAudits.id} desc)`.as(
        "n",
      ),
    })
    .from(readinessResults)
    .innerJoin(
      readinessAudits,
      eq(readinessAudits.id, readinessResults.auditId),
    )
    .where(
      and(
        eq(readinessAudits.projectId, projectId),
        eq(readinessResults.status, "checked"),
      ),
    )
    .as("ranked");
  const rows = await db
    .select({ result: readinessResults, checkedAt: ranked.checkedAt })
    .from(ranked)
    .innerJoin(readinessResults, eq(readinessResults.id, ranked.resultId))
    .where(eq(ranked.n, 1))
    .orderBy(
      desc(ranked.auditCreatedAt),
      desc(readinessResults.auditId),
      readinessResults.url,
    )
    .limit(limit);
  const withChecks = await attachChecks(rows.map((r) => r.result));
  return withChecks.map((result, i) => ({
    ...result,
    checkedAt: rows[i].checkedAt,
  }));
}

export const ReadinessRepository = {
  createAudit,
  markRunning,
  saveResult,
  failPendingResults,
  completeAudit,
  getAudit,
  getLatestAuditId,
  listActiveAudits,
  listAudits,
  listLatestCheckedResults,
};
