import { env, type WorkflowStep } from "cloudflare:workers";
import { chunk, unique } from "remeda";
import { checkUsageCreditsDepleted } from "@/server/billing/subscription";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { syncActions } from "@/server/features/growth-actions/services/syncActions";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { GrowthAnalysisRepository as repo } from "@/server/features/growth-analysis/repositories/GrowthAnalysisRepository";
import { collectSource } from "@/server/features/growth-analysis/services/analysisCandidates";
import {
  canWriteAnalysisText,
  PROPOSALS_PER_CALL,
  ruleSummary,
  writeProposalTexts,
  writeSummary,
} from "@/server/features/growth-analysis/services/analysisText";
import { proposeActions } from "@/server/features/growth-analysis/services/proposeActions";
import { setupCandidates } from "@/server/features/growth-analysis/services/setupCandidates";
import type {
  CollectContext,
  Collected,
} from "@/server/features/growth-analysis/services/signalCandidate";
import { asAppError, describeError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP, SINGLE_ATTEMPT } from "@/server/workflows/stepConfigs";
import { ANALYSIS_CALL_MAX_USD } from "@/shared/growth-analysis-cost";
import {
  ANALYSIS_SOURCES,
  type AnalysisSource,
} from "@/types/schemas/growthAnalysis";

type Payload = Pick<
  GrowthJobParams,
  "projectId" | "organizationId" | "customer" | "subjectId"
> & { analysisId: string };

/** Anything but "ok" ends the paid calls of this run. */
type TextOutcome =
  | "ok"
  | "cap_reached"
  | "model_failed"
  | "INSUFFICIENT_CREDITS"
  | "stopped";

// Analytics gives the other readers the business value of a page.
const COLLECT_ORDER = unique<AnalysisSource[]>([
  "analytics",
  ...ANALYSIS_SOURCES,
]);

// A step output holds at most 1 MiB, and a stored character takes up to 2 bytes.
const MAX_COLLECTED_CHARS = 500_000;

const toMicros = (usd: number) => Math.round(usd * 1e6);

/**
 * Reads the project's data, proposes actions and ranks them, then optionally
 * lets a model rewrite the text within the cap. Everything before the model is
 * free and repeatable, and the saved results stay when a later step fails.
 * `subjectId` is the workflow instance that owns the run.
 */
export async function runGrowthAnalysisJob(
  payload: Payload,
  step: WorkflowStep,
): Promise<void> {
  const { projectId, analysisId, subjectId: instanceId } = payload;
  try {
    const run = await pgStep(step, "start", FREE_STEP, () => startRun(payload));
    if (!run) return;
    await pgStep(step, "sync", FREE_STEP, async () => {
      await syncActions(projectId, SYSTEM_ACTOR);
      return null;
    });

    const collected: Collected[] = [];
    let rates: CollectContext["rates"] = {};
    for (const source of COLLECT_ORDER) {
      const found = await collectStep(payload, step, source, {
        now: run.now,
        rates,
      });
      collected.push(found);
      rates = found.rates ?? rates;
    }

    const { modelTextIds } = await pgStep(step, "propose", FREE_STEP, () =>
      propose(payload, run, collected),
    );

    const calls = run.useModel
      ? chunk(modelTextIds, PROPOSALS_PER_CALL).map((actionIds, i) => ({
          name: `text-${i}`,
          write: () => writeTexts(payload, actionIds),
        }))
      : [];
    if (run.useModel && run.summarySource !== "model")
      calls.push({ name: "summary", write: () => rewriteSummary(payload) });
    let outcome: TextOutcome = "ok";
    for (const { name, write } of calls) {
      outcome = run.depleted
        ? "INSUFFICIENT_CREDITS"
        : await pgStep(step, name, SINGLE_ATTEMPT, write);
      if (outcome !== "ok") break;
    }

    const sourceFailed = collected.some((c) => c.input.status === "failed");
    await pgStep(step, "complete", FREE_STEP, () =>
      complete(payload, outcome, sourceFailed),
    );
  } catch (error) {
    const code = asAppError(error)?.code ?? "INTERNAL_ERROR";
    await pgStep(step, "fail", FREE_STEP, async () => {
      await repo.finish(projectId, analysisId, instanceId, {
        status: "interrupted",
        partialReason: null,
        error: code,
        completedAt: new Date().toISOString(),
      });
      return null;
    });
    throw error;
  }
}

/** The running run while this instance owns it. */
async function getOwnRun({ projectId, analysisId, subjectId }: Payload) {
  const run = await repo.get(projectId, analysisId);
  return run?.status === "running" && run.instanceId === subjectId ? run : null;
}

async function startRun(payload: Payload) {
  const { projectId, analysisId, subjectId, customer } = payload;
  // The second read covers a retry after the run was already marked.
  const run =
    (await repo.markRunning(projectId, analysisId, subjectId)) ??
    (await getOwnRun(payload));
  if (!run) return null;
  // A run confirmed at no cost stays without a model.
  const useModel =
    run.estimatedCostUsd > 0 && (await canWriteAnalysisText(env));
  return {
    now: new Date().toISOString(),
    createdAt: run.createdAt,
    createdByUserId: run.createdByUserId,
    summarySource: run.summarySource,
    useModel,
    depleted:
      useModel &&
      (await isHostedServerAuthMode()) &&
      (await checkUsageCreditsDepleted({ ...customer, projectId })).depleted,
  };
}

/** Reads one source and saves its input row; a failed step is a failed source. */
async function collectStep(
  { projectId, analysisId, subjectId }: Payload,
  step: WorkflowStep,
  source: AnalysisSource,
  ctx: CollectContext,
): Promise<Collected> {
  try {
    return await pgStep(step, `collect-${source}`, FREE_STEP, async () => {
      const found = await boundCollected(
        projectId,
        await collectSource(projectId, source, ctx),
      );
      await repo.saveInput(projectId, analysisId, subjectId, found.input);
      return found;
    });
  } catch (error) {
    console.error(
      "growth_analysis.collect_step_failed",
      projectId,
      source,
      describeError(error),
    );
    return pgStep(step, `collect-${source}-failed`, FREE_STEP, async () => {
      const input = {
        source,
        status: "failed" as const,
        rowCount: null,
        fromDate: null,
        toDate: null,
      };
      await repo.saveInput(projectId, analysisId, subjectId, input);
      return { input, candidates: [], reported: [], judged: [] };
    });
  }
}

/**
 * Keeps the step output small. Only stored sources can be withdrawn or
 * resolved, so other keys decide nothing; the last candidates go when the rest is still
 * too long.
 */
async function boundCollected(
  projectId: string,
  found: Collected,
): Promise<Collected> {
  const decisive = new Set(
    [
      ...(await GrowthActionRepository.listSources(projectId)),
      ...found.candidates.flatMap((candidate) => candidate.sources),
    ].map((source) => source.sourceKey),
  );
  const bounded = {
    ...found,
    candidates: [...found.candidates],
    reported: found.reported.filter((key) => decisive.has(key)),
    cleared: found.cleared?.filter((key) => decisive.has(key)),
  };
  while (
    bounded.candidates.length > 0 &&
    JSON.stringify(bounded).length > MAX_COLLECTED_CHARS
  )
    bounded.candidates.pop();
  return bounded;
}

async function propose(
  { projectId, analysisId, subjectId }: Payload,
  run: NonNullable<Awaited<ReturnType<typeof startRun>>>,
  collected: Collected[],
) {
  const sources = await GrowthActionRepository.listSources(projectId);
  const openSetupKeys = new Set(
    sources
      .filter(
        (source) =>
          source.state === "open" &&
          source.sourceKey.startsWith("signal:setup:"),
      )
      .map((source) => source.sourceKey),
  );
  return proposeActions({
    projectId,
    analysis: {
      id: analysisId,
      createdAt: run.createdAt,
      instanceId: subjectId,
      summarySource: run.summarySource,
    },
    collected,
    setup: setupCandidates(projectId, collected, openSetupKeys),
    actor: { kind: "analysis", userId: run.createdByUserId, label: null },
  });
}

/** One model call within the cap; its text is saved before the outcome counts. */
async function payForText<T>(
  payload: Payload,
  call: (
    context: Pick<
      Parameters<typeof writeSummary>[0],
      "customer" | "projectId" | "onCost"
    >,
  ) => Promise<{ value: T | null; costUsd: number; error: string | null }>,
  save: (value: T) => Promise<void>,
): Promise<TextOutcome> {
  const { projectId, analysisId, customer } = payload;
  const run = await getOwnRun(payload);
  if (!run || ANALYSIS_CALL_MAX_USD === null) return "stopped";
  if (
    toMicros(run.actualCostUsd + ANALYSIS_CALL_MAX_USD) > toMicros(run.capUsd)
  )
    return "cap_reached";

  const { value, costUsd, error } = await call({
    customer: { ...customer, projectId },
    projectId,
    onCost: (usd) => repo.addCost(projectId, analysisId, usd),
  });
  if (value !== null) await save(value);
  if (toMicros(costUsd) > toMicros(ANALYSIS_CALL_MAX_USD)) return "cap_reached";
  if (error === "INSUFFICIENT_CREDITS") return error;
  return error ? "model_failed" : "ok";
}

/** Model titles and reasons for the proposals that still have rule text. */
async function writeTexts(
  payload: Payload,
  actionIds: string[],
): Promise<TextOutcome> {
  const { projectId, analysisId, subjectId } = payload;
  const [links, actions] = await Promise.all([
    repo.listLinks(projectId, analysisId),
    GrowthActionRepository.listActions(projectId),
  ]);
  const ruleTextIds = new Set(
    links
      .filter((link) => link.textSource === "rule")
      .map((link) => link.actionId),
  );
  // saveTexts refuses the others, so their text would be paid for nothing.
  const writable = actions.filter(
    (action) =>
      actionIds.includes(action.id) &&
      ruleTextIds.has(action.id) &&
      action.origin === "analysis" &&
      action.status === "proposed" &&
      action.textEditedAt === null,
  );
  if (writable.length === 0) return "ok";
  const proposals = await Promise.all(
    writable.map(async ({ id, title, reason }) => ({
      id,
      title,
      reason,
      evidence: (await GrowthActionRepository.listEvidence(projectId, id)).map(
        ({ label, valueText }) =>
          valueText ? `${label}: ${valueText}` : label,
      ),
    })),
  );
  return payForText(
    payload,
    (context) => writeProposalTexts({ ...context, proposals }),
    (texts) =>
      repo.saveTexts(
        projectId,
        analysisId,
        subjectId,
        texts.map(({ id, title, reason }) => ({ actionId: id, title, reason })),
      ),
  );
}

/** The rule summary with the actions' current titles. */
async function loadRuleSummary({ projectId, analysisId }: Payload) {
  const [inputs, actions] = await Promise.all([
    repo.listInputs(projectId, analysisId),
    repo.listLinks(projectId, analysisId),
  ]);
  return { summary: ruleSummary({ inputs, actions }), actions };
}

async function rewriteSummary(payload: Payload): Promise<TextOutcome> {
  const { projectId, analysisId, subjectId } = payload;
  const rule = await loadRuleSummary(payload);
  return payForText(
    payload,
    (context) => writeSummary({ ...context, ...rule }),
    (summary) =>
      repo.saveSummary(projectId, analysisId, subjectId, {
        summary,
        source: "model",
      }),
  );
}

async function complete(
  payload: Payload,
  outcome: TextOutcome,
  sourceFailed: boolean,
) {
  const { projectId, analysisId, subjectId } = payload;
  const run = await getOwnRun(payload);
  if (!run) return null;
  // The rule summary quotes titles, which the model may have rewritten since.
  if (run.summarySource !== "model") {
    const { summary } = await loadRuleSummary(payload);
    await repo.saveSummary(projectId, analysisId, subjectId, {
      summary,
      source: "rule",
    });
  }
  const completedAt = new Date().toISOString();
  // Interrupted, not partial, so that the run can be resumed.
  if (outcome === "INSUFFICIENT_CREDITS") {
    await repo.finish(projectId, analysisId, subjectId, {
      status: "interrupted",
      partialReason: null,
      error: outcome,
      completedAt,
    });
    return null;
  }
  const partialReason =
    outcome === "cap_reached"
      ? outcome
      : sourceFailed
        ? "source_failed"
        : outcome === "model_failed"
          ? outcome
          : null;
  await repo.finish(projectId, analysisId, subjectId, {
    status: partialReason ? "partial" : "completed",
    partialReason,
    error: null,
    completedAt,
  });
  return null;
}
