import { env } from "cloudflare:workers";
import {
  claimAllowance,
  getAllowanceUsage,
  releaseAllowance,
} from "@/server/billing/allowances";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ReadinessRepository } from "@/server/features/readiness/repositories/ReadinessRepository";
import { AUDIT_STOPPED_ERROR } from "@/server/features/readiness/services/readinessAuditJob";
import { AppError } from "@/server/lib/errors";
import { decodeCursor, encodeCursor } from "@/server/lib/pageCursor";
import { READINESS_FIX_TEXT } from "@/server/lib/readiness/checks";
import { validatePageUrl } from "@/server/lib/readiness/fetchPage";
import { RECOMMENDED_READING_AGE } from "@/server/lib/readiness/readingAge";
import {
  finishGrowthJob,
  growthJobStopped,
  startGrowthJob,
} from "@/server/workflows/growthJobs";
import {
  READINESS_CHECKS,
  type ReadinessAuditDetail,
  type ReadinessAuditSummary,
  type ReadinessCheck,
  type ReadinessHistoryPage,
  type ReadinessOverview,
  type ReadinessResultView,
} from "@/types/schemas/readiness";

type AuditRow = NonNullable<
  Awaited<ReturnType<typeof ReadinessRepository.getAudit>>
>["audit"];
type AuditStatsRow = Awaited<
  ReturnType<typeof ReadinessRepository.listAudits>
>[number];
type ResultWithChecks = NonNullable<
  Awaited<ReturnType<typeof ReadinessRepository.getAudit>>
>["results"][number];

const ALLOWANCE = "readiness_url";
const HISTORY_PAGE_SIZE = 50;

function summarize(
  audit: AuditRow,
  stats: Pick<
    ReadinessAuditSummary,
    "passed" | "applicable" | "checkedCount" | "unreachableCount"
  >,
): ReadinessAuditSummary {
  return {
    id: audit.id,
    status: audit.status,
    urlCount: audit.urlCount,
    createdAt: audit.createdAt,
    completedAt: audit.completedAt,
    durationMs: audit.durationMs,
    ...stats,
  };
}

function toResultView(result: ResultWithChecks): ReadinessResultView {
  const checks: ReadinessResultView["checks"] = {};
  const fixes: ReadinessResultView["fixes"] = [];
  for (const row of result.checks) {
    checks[row.check] = row.outcome;
    if (row.outcome !== "fail") continue;
    for (const reason of row.detail?.split(",") ?? []) {
      const text = READINESS_FIX_TEXT[`${row.check}:${reason}`];
      if (text) fixes.push({ check: row.check, text });
    }
  }
  return {
    id: result.id,
    url: result.url,
    status: result.status,
    error: result.error,
    checks,
    readingAge: result.readingAge,
    questionRatio: result.questionRatio,
    passed: result.passed,
    applicable: result.applicable,
    score: result.applicable ? (result.passed ?? 0) / result.applicable : null,
    fixes,
  };
}

function toSummary(row: AuditStatsRow): ReadinessAuditSummary {
  return summarize(row, row);
}

async function startAudit(input: {
  customer: BillingCustomerContext & { projectId: string };
  urls: string[];
}) {
  const { customer } = input;
  const { projectId, organizationId } = customer;
  const prepared = await Promise.all(input.urls.map(validatePageUrl));
  const byUrl = new Map(prepared.map((p) => [p.url, p]));
  const auditId = crypto.randomUUID();
  // A private or blocked host can never be fetched: stored unreachable, no allowance.
  const results = [...byUrl.values()].map(({ url, error }) => ({
    id: crypto.randomUUID(),
    url,
    status: error ? ("unreachable" as const) : ("pending" as const),
    error,
  }));
  const claimedIds = results
    .filter((r) => r.status === "pending")
    .map((r) => r.id);
  const release = () =>
    Promise.all(
      claimedIds.map((subjectId) =>
        releaseAllowance({ organizationId, allowance: ALLOWANCE, subjectId }),
      ),
    );

  await claimAllowance({
    organizationId,
    allowance: ALLOWANCE,
    subjectIds: claimedIds,
  });

  try {
    await ReadinessRepository.createAudit(
      {
        id: auditId,
        projectId,
        createdBy: customer.userId,
        createdAt: new Date().toISOString(),
      },
      results,
    );
  } catch (error) {
    await release();
    throw error;
  }

  try {
    await startGrowthJob(env, {
      kind: "readinessAudit",
      projectId,
      organizationId,
      subjectId: auditId,
      customer,
    });
  } catch (error) {
    await ReadinessRepository.failPendingResults(
      projectId,
      auditId,
      "The audit could not start.",
    );
    await release();
    await ReadinessRepository.completeAudit(projectId, auditId, {
      status: "failed",
      completedAt: new Date().toISOString(),
      durationMs: null,
    });
    throw error;
  }

  return { auditId, urlCount: results.length };
}

/** Fails audits whose workflow stopped without settling them, and gives their unchecked URLs' allowance back. */
async function reconcileStaleAudits(projectId: string, organizationId: string) {
  for (const audit of await ReadinessRepository.listActiveAudits(projectId)) {
    if (!(await growthJobStopped(env, audit.id, audit.createdAt))) continue;
    console.warn(`[readiness] ${audit.id} workflow stopped; failing the audit`);
    const unchecked = await ReadinessRepository.failPendingResults(
      projectId,
      audit.id,
      AUDIT_STOPPED_ERROR,
    );
    await Promise.all(
      unchecked.map((subjectId) =>
        releaseAllowance({ organizationId, allowance: ALLOWANCE, subjectId }),
      ),
    );
    // Last, so a crash above leaves the audit active and the next read retries.
    await ReadinessRepository.completeAudit(projectId, audit.id, {
      status: "failed",
      completedAt: new Date().toISOString(),
      durationMs: null,
    });
    await finishGrowthJob(projectId, audit.id);
  }
}

async function getOverview(input: {
  projectId: string;
  organizationId: string;
}): Promise<ReadinessOverview> {
  await reconcileStaleAudits(input.projectId, input.organizationId);
  const [usage, audits, latest] = await Promise.all([
    getAllowanceUsage(input.organizationId, ALLOWANCE),
    ReadinessRepository.listAudits(input.projectId, { limit: 1 }),
    ReadinessRepository.listLatestCheckedResults(input.projectId),
  ]);

  const passed = latest.reduce((sum, r) => sum + (r.passed ?? 0), 0);
  const applicable = latest.reduce((sum, r) => sum + (r.applicable ?? 0), 0);

  const failCounts = new Map<ReadinessCheck, number>();
  for (const result of latest)
    for (const row of result.checks)
      if (row.outcome === "fail")
        failCounts.set(row.check, (failCounts.get(row.check) ?? 0) + 1);
  // Ties go to the earlier check in READINESS_CHECKS order.
  let mostMissingCheck: ReadinessCheck | null = null;
  let mostFails = 0;
  for (const check of READINESS_CHECKS) {
    const fails = failCounts.get(check) ?? 0;
    if (fails > mostFails) {
      mostMissingCheck = check;
      mostFails = fails;
    }
  }

  const ages = latest.flatMap((r) =>
    r.readingAge === null ? [] : [r.readingAge],
  );
  const lastAudit = audits[0];

  return {
    usage,
    lastAudit: lastAudit ? toSummary(lastAudit) : null,
    passed,
    applicable,
    passRate: applicable ? passed / applicable : null,
    mostMissingCheck,
    avgReadingAge: ages.length
      ? ages.reduce((sum, age) => sum + age, 0) / ages.length
      : null,
    recommendedReadingAge: RECOMMENDED_READING_AGE,
  };
}

/** The given audit, or the latest when omitted (null if there is none). */
async function getAudit(input: {
  projectId: string;
  organizationId: string;
  auditId?: string;
}): Promise<ReadinessAuditDetail | null> {
  const { projectId, auditId } = input;
  await reconcileStaleAudits(projectId, input.organizationId);
  const id = auditId ?? (await ReadinessRepository.getLatestAuditId(projectId));
  if (!id) return null;
  const found = await ReadinessRepository.getAudit(projectId, id);
  if (!found)
    throw new AppError(
      "NOT_FOUND",
      "Readiness audit not found in this project.",
    );

  const checked = found.results.filter((r) => r.status === "checked");
  return {
    audit: summarize(found.audit, {
      passed: checked.reduce((sum, r) => sum + (r.passed ?? 0), 0),
      applicable: checked.reduce((sum, r) => sum + (r.applicable ?? 0), 0),
      checkedCount: checked.length,
      unreachableCount: found.results.filter((r) => r.status === "unreachable")
        .length,
    }),
    results: found.results.map(toResultView),
  };
}

async function listAudits(input: {
  projectId: string;
  cursor?: string;
  url?: string;
}): Promise<ReadinessHistoryPage> {
  const rows = await ReadinessRepository.listAudits(input.projectId, {
    limit: HISTORY_PAGE_SIZE + 1,
    cursor: input.cursor ? decodeCursor(input.cursor) : undefined,
    url: input.url || undefined,
  });
  const page = rows.slice(0, HISTORY_PAGE_SIZE);
  const last = page.at(-1);
  return {
    audits: page.map((row) => ({ ...toSummary(row), urls: row.urls })),
    nextCursor:
      last && rows.length > HISTORY_PAGE_SIZE ? encodeCursor(last) : null,
  };
}

export const ReadinessService = {
  startAudit,
  getOverview,
  getAudit,
  listAudits,
};
