import { env } from "cloudflare:workers";
import { groupBy, sortBy } from "remeda";
import {
  checkUsageCreditsDepleted,
  type BillingCustomerContext,
} from "@/server/billing/subscription";
import { syncActions } from "@/server/features/growth-actions/services/syncActions";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { GrowthAnalysisRepository as repo } from "@/server/features/growth-analysis/repositories/GrowthAnalysisRepository";
import { checkSources } from "@/server/features/growth-analysis/services/analysisCandidates";
import {
  canWriteAnalysisText,
  PROPOSALS_PER_CALL,
} from "@/server/features/growth-analysis/services/analysisText";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  finishGrowthJob,
  growthJobStopped,
  startGrowthJob,
} from "@/server/workflows/growthJobs";
import { creditsForProviderUsd } from "@/shared/billing";
import {
  ANALYSIS_CALL_MAX_USD,
  DEFAULT_ANALYSIS_CAP_USD,
} from "@/shared/growth-analysis-cost";
import { ANALYSIS_SOURCE_INFO } from "@/shared/growth-analysis-sources";
import {
  ANALYSIS_SOURCES,
  type GrowthAnalysisEstimate,
  type GrowthAnalysisHistoryRow,
  type GrowthAnalysisResult,
  type GrowthAnalysisSummaryRow,
} from "@/types/schemas/growthAnalysis";

type Run = NonNullable<Awaited<ReturnType<typeof repo.get>>>;
type Customer = BillingCustomerContext & { projectId: string };

const MAX_PROPOSALS = 10;
const HISTORY_LIMIT = 200;

// A frozen workflow reports "running" for good, and no cancel exists, so give
// up well before the 12 h default. A run is far shorter than this.
const STUCK_AFTER_MS = 60 * 60_000;

const INTERRUPTED = {
  status: "interrupted",
  partialReason: null,
  error: "INTERNAL_ERROR",
} as const;

/** Interrupts the active run when its workflow stopped without finishing it. */
async function takeOverStaleRun(projectId: string) {
  const run = await repo.getActive(projectId);
  if (!run?.instanceId) return;
  // A resume starts a new instance on an old row, so created_at is too early.
  const startedAt = run.startedAt ?? run.createdAt;
  if (!(await growthJobStopped(env, run.instanceId, startedAt, STUCK_AFTER_MS)))
    return;
  console.warn(`[growth-analysis] ${run.id} workflow stopped; interrupting`);
  const finished = await repo.finish(projectId, run.id, run.instanceId, {
    ...INTERRUPTED,
    completedAt: new Date().toISOString(),
  });
  if (finished) await finishGrowthJob(projectId, run.instanceId);
}

/**
 * The most a run can cost: text for the maximum number of proposals and one
 * summary. 0 when no model call can start.
 */
async function estimateCost() {
  const modelAvailable = await canWriteAnalysisText(env);
  return {
    modelAvailable,
    costUsd: modelAvailable
      ? (Math.ceil(MAX_PROPOSALS / PROPOSALS_PER_CALL) + 1) *
        (ANALYSIS_CALL_MAX_USD ?? 0)
      : 0,
  };
}

/** Reads stored data only; calls no provider. */
async function estimate(projectId: string): Promise<GrowthAnalysisEstimate> {
  await takeOverStaleRun(projectId);
  const [cost, hosted, available, active] = await Promise.all([
    estimateCost(),
    isHostedServerAuthMode(),
    checkSources(projectId),
    repo.getActive(projectId),
  ]);
  return {
    ...cost,
    costCredits: hosted ? creditsForProviderUsd(cost.costUsd) : null,
    sources: ANALYSIS_SOURCES.filter((source) => available[source]),
    missing: ANALYSIS_SOURCES.filter((source) => !available[source]).map(
      (source) => ({ source, ...ANALYSIS_SOURCE_INFO[source] }),
    ),
    activeAnalysisId: active?.id ?? null,
  };
}

/** The current estimate, once the caller has confirmed it and can pay. */
async function confirmCost(customer: Customer, maxCostUsd: number) {
  const { costUsd } = await estimateCost();
  if (Math.round(costUsd * 1e6) > Math.round(maxCostUsd * 1e6))
    throw new AppError(
      "VALIDATION_ERROR",
      "The estimate changed. Review the new cost before starting.",
    );
  // Only a depleted balance refuses: the estimate is an upper bound.
  if (
    costUsd > 0 &&
    (await isHostedServerAuthMode()) &&
    (await checkUsageCreditsDepleted(customer)).depleted
  )
    throw new AppError(
      "INSUFFICIENT_CREDITS",
      "Not enough credits to run a growth analysis.",
    );
  return costUsd;
}

const limitCap = (capUsd: number) =>
  Math.min(capUsd, DEFAULT_ANALYSIS_CAP_USD ?? Infinity);

async function startJob(
  customer: Customer,
  analysisId: string,
  instanceId: string,
) {
  const { projectId, organizationId } = customer;
  try {
    await startGrowthJob(env, {
      kind: "growthAnalysis",
      projectId,
      organizationId,
      subjectId: instanceId,
      customer,
      analysisId,
    });
  } catch (error) {
    await repo.finish(projectId, analysisId, instanceId, {
      ...INTERRUPTED,
      completedAt: new Date().toISOString(),
    });
    throw error;
  }
}

/** `maxCostUsd` only refuses a higher estimate; it never raises the cap. */
async function start(input: {
  customer: Customer;
  maxCostUsd: number;
}): Promise<{ analysisId: string; capUsd: number }> {
  const { customer } = input;
  await takeOverStaleRun(customer.projectId);
  const costUsd = await confirmCost(customer, input.maxCostUsd);

  const analysisId = crypto.randomUUID();
  const instanceId = crypto.randomUUID();
  const capUsd = limitCap(costUsd);
  const now = new Date().toISOString();
  await repo.createRun({
    id: analysisId,
    projectId: customer.projectId,
    trigger: "manual",
    status: "queued",
    instanceId,
    createdByUserId: customer.userId,
    createdAt: now,
    startedAt: now,
    estimatedCostUsd: costUsd,
    capUsd,
  });
  await startJob(customer, analysisId, instanceId);
  return { analysisId, capUsd };
}

/** Runs an interrupted analysis again; model text it already has is kept. */
async function resume(input: {
  customer: Customer;
  analysisId: string;
  maxCostUsd: number;
}): Promise<{ analysisId: string }> {
  const { customer, analysisId } = input;
  const { projectId } = customer;
  const notInterrupted = () =>
    new AppError("CONFLICT", "Only an interrupted analysis can be resumed.");
  await takeOverStaleRun(projectId);
  const run = await repo.get(projectId, analysisId);
  if (!run) throw new AppError("NOT_FOUND", "Analysis not found.");
  if (run.status !== "interrupted") throw notInterrupted();
  const costUsd = await confirmCost(customer, input.maxCostUsd);

  const instanceId = crypto.randomUUID();
  const requeued = await repo.requeue(projectId, analysisId, {
    instanceId,
    startedAt: new Date().toISOString(),
    estimatedCostUsd: costUsd,
    capUsd: limitCap(run.actualCostUsd + costUsd),
  });
  if (!requeued) throw notInterrupted();
  await startJob(customer, analysisId, instanceId);
  return { analysisId };
}

const toSummaryRow = (run: Run): GrowthAnalysisSummaryRow => ({
  id: run.id,
  trigger: run.trigger,
  status: run.status,
  createdAt: run.createdAt,
  completedAt: run.completedAt,
  estimatedCostUsd: run.estimatedCostUsd,
  actualCostUsd: run.actualCostUsd,
  partialReason: run.partialReason,
  skipReason: run.skipReason,
  error: run.error,
});

/** Newest first. */
async function list(projectId: string): Promise<GrowthAnalysisHistoryRow[]> {
  await takeOverStaleRun(projectId);
  const [runs, used] = await Promise.all([
    repo.list(projectId, HISTORY_LIMIT),
    repo.listUsedSources(projectId),
  ]);
  const usedById = groupBy(used, (row) => row.analysisId);
  return runs.map((run) => {
    const sources = new Set(usedById[run.id]?.map((row) => row.source));
    return {
      ...toSummaryRow(run),
      sourcesUsed: ANALYSIS_SOURCES.filter((source) => sources.has(source)),
    };
  });
}

/** The newest analysis without an id; null when there is none. */
async function get(
  projectId: string,
  analysisId?: string,
): Promise<GrowthAnalysisResult | null> {
  await takeOverStaleRun(projectId);
  const run = analysisId
    ? await repo.get(projectId, analysisId)
    : (await repo.list(projectId, 1))[0];
  if (!run) {
    if (analysisId) throw new AppError("NOT_FOUND", "Analysis not found.");
    return null;
  }
  // The result shows the current status of its actions.
  // Skipped while the run is in flight: the client polls, and the poll that finds it finished syncs.
  if (run.status !== "queued" && run.status !== "running") {
    await syncActions(projectId, SYSTEM_ACTOR);
  }
  const [inputs, actions] = await Promise.all([
    repo.listInputs(projectId, run.id),
    repo.listLinks(projectId, run.id),
  ]);
  return {
    analysis: {
      ...toSummaryRow(run),
      capUsd: run.capUsd,
      summary: run.summary,
      summarySource: run.summarySource,
      startedAt: run.startedAt,
    },
    inputs: sortBy(inputs, (row) => ANALYSIS_SOURCES.indexOf(row.source)).map(
      (row) => ({ ...row, ...ANALYSIS_SOURCE_INFO[row.source] }),
    ),
    actions,
  };
}

export const GrowthAnalysisService = { estimate, start, resume, list, get };
