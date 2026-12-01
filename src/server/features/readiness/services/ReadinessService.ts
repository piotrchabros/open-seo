import { env } from "cloudflare:workers";
import {
  claimAllowance,
  getAllowanceUsage,
  releaseAllowance,
} from "@/server/billing/allowances";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ReadinessRepository } from "@/server/features/readiness/repositories/ReadinessRepository";
import { normalizeAndValidateStartUrl } from "@/server/lib/audit/url-policy";
import { AppError } from "@/server/lib/errors";
import { READINESS_FIX_TEXT } from "@/server/lib/readiness/checks";
import { RECOMMENDED_READING_AGE } from "@/server/lib/readiness/readingAge";
import { startGrowthJob } from "@/server/workflows/growthJobs";
import {
  READINESS_CHECKS,
  type ReadinessAuditDetail,
  type ReadinessAuditSummary,
  type ReadinessCheck,
  type ReadinessHistoryRow,
  type ReadinessOverview,
  type ReadinessResultView,
} from "@/types/schemas/readiness";

type AuditRow = NonNullable<
  Awaited<ReturnType<typeof ReadinessRepository.getAudit>>
>["audit"];
type AuditStatsRow = Awaited<
  ReturnType<typeof ReadinessRepository.listAudits>
>[number];
type ResultWithChecks = Awaited<
  ReturnType<typeof ReadinessRepository.listLatestCheckedResults>
>[number];

const ALLOWANCE = "readiness_url";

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
  const normalized = await Promise.all(
    input.urls.map(normalizeAndValidateStartUrl),
  );
  const urls = [...new Set(normalized)];
  const auditId = crypto.randomUUID();
  const results = urls.map((url) => ({ id: crypto.randomUUID(), url }));
  const resultIds = results.map((r) => r.id);
  const release = () =>
    Promise.all(
      resultIds.map((subjectId) =>
        releaseAllowance({ organizationId, allowance: ALLOWANCE, subjectId }),
      ),
    );

  await claimAllowance({
    organizationId,
    allowance: ALLOWANCE,
    subjectIds: resultIds,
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

  return { auditId, urlCount: urls.length };
}

async function getOverview(input: {
  projectId: string;
  organizationId: string;
}): Promise<ReadinessOverview> {
  const [usage, audits, latest] = await Promise.all([
    getAllowanceUsage(input.organizationId, ALLOWANCE),
    ReadinessRepository.listAudits(input.projectId, 1),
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
async function getAudit(
  projectId: string,
  auditId?: string,
): Promise<ReadinessAuditDetail | null> {
  const id = auditId ?? (await ReadinessRepository.getLatestAuditId(projectId));
  if (!id) return null;
  const found = await ReadinessRepository.getAudit(projectId, id);
  if (!found) throw new AppError("NOT_FOUND");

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

async function listAudits(projectId: string): Promise<ReadinessHistoryRow[]> {
  const rows = await ReadinessRepository.listAudits(projectId);
  return rows.map((row) => ({ ...toSummary(row), urls: row.urls }));
}

export const ReadinessService = {
  startAudit,
  getOverview,
  getAudit,
  listAudits,
};
