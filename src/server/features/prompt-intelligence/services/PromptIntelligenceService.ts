import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { loadAiVisibilityMetrics } from "@/server/features/ai-visibility/services/aiVisibilityMetrics";
import { saveTracker } from "@/server/features/ai-visibility/services/aiVisibilitySetup";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { AppError } from "@/server/lib/errors";
import {
  FUNNEL_STAGES,
  type FunnelStage,
  type HealthFactor,
  type PromptClassification,
  type PromptIntelligence,
  type PromptPriority,
} from "@/shared/prompt-intelligence";
import type {
  BulkPromptActionInput,
  OverridePromptClassificationInput,
  PromptIntelligenceInput,
} from "@/types/schemas/promptIntelligence";
import {
  PromptClassificationRepository as repo,
  type ClassificationRow,
  type OverrideRow,
} from "../repositories/PromptClassificationRepository";
import { hasRecentGrowthJob } from "@/server/workflows/growthJobs";
import {
  hasClassificationModel,
  startPromptClassification,
} from "./promptClassificationJob";

function toClassification(
  row: ClassificationRow,
  promptCreatedAt: string,
): PromptClassification {
  return {
    health: row.health,
    healthFactor: row.healthFactor,
    fit: row.fit,
    classifiedAt: row.classifiedAt,
    stale: row.classifiedAt < promptCreatedAt,
  };
}

/** Each field takes the person's value first, then the AI's. */
function toPriority(
  classification: ClassificationRow | null,
  override: OverrideRow | null,
): PromptPriority {
  const userPriority = override?.priority ?? null;
  const userStage = override?.funnelStage ?? null;
  const aiPriority = classification?.priority ?? null;
  const aiStage = classification?.funnelStage ?? null;
  return {
    priority: userPriority ?? aiPriority,
    prioritySource:
      userPriority !== null ? "user" : aiPriority !== null ? "ai" : null,
    funnelStage: userStage ?? aiStage,
    funnelSource: userStage !== null ? "user" : aiStage !== null ? "ai" : null,
  };
}

const emptyStages = (): Record<FunnelStage, number> => ({
  awareness: 0,
  consideration: 0,
  comparison: 0,
  decision: 0,
});

async function getPromptIntelligence(
  input: PromptIntelligenceInput,
): Promise<PromptIntelligence> {
  const [prompts, metrics] = await Promise.all([
    repo.listForProject(input.projectId),
    loadAiVisibilityMetrics({
      projectId: input.projectId,
      from: input.from,
      to: input.to,
      engines: input.engines,
    }),
  ]);
  const rows = prompts.map((prompt) => ({
    ...prompt,
    ...toPriority(prompt.classification, prompt.override),
    classification: prompt.classification
      ? toClassification(prompt.classification, prompt.createdAt)
      : null,
  }));

  // The summary and funnel cover every unarchived prompt, whatever the filters.
  const unarchived = rows.filter((p) => !p.archived);
  const rated = unarchived.flatMap((p) =>
    p.classification ? [p.classification] : [],
  );
  const health = { healthy: 0, average: 0, weak: 0 };
  const fit = { fits: 0, partial: 0, off_profile: 0 };
  const factors = new Map<HealthFactor, number>();
  const funnel: PromptIntelligence["funnel"] = {};
  const stageTotals = emptyStages();
  for (const r of rated) {
    health[r.health]++;
    fit[r.fit]++;
    if (r.healthFactor)
      factors.set(r.healthFactor, (factors.get(r.healthFactor) ?? 0) + 1);
  }
  let prioritySum = 0;
  let prioritized = 0;
  let staged = 0;
  for (const p of unarchived) {
    if (p.priority !== null) {
      prioritySum += p.priority;
      prioritized++;
    }
    if (p.funnelStage !== null) {
      funnel[p.topic] ??= emptyStages();
      funnel[p.topic][p.funnelStage]++;
      stageTotals[p.funnelStage]++;
      staged++;
    }
  }
  let topFactor: HealthFactor | null = null;
  for (const [factor, n] of factors)
    if (!topFactor || n > (factors.get(topFactor) ?? 0)) topFactor = factor;
  let leastCoveredStage: FunnelStage | null = null;
  if (staged > 0)
    for (const stage of FUNNEL_STAGES)
      if (
        !leastCoveredStage ||
        stageTotals[stage] < stageTotals[leastCoveredStage]
      )
        leastCoveredStage = stage;

  const metricsByPrompt = new Map(
    metrics.byPrompt.map((row) => [row.promptId, row]),
  );
  return {
    ratingsAvailable: hasClassificationModel(),
    summary: {
      priority:
        prioritized > 0
          ? Math.round((prioritySum / prioritized) * 10) / 10
          : null,
      health: { ...health, topFactor },
      fit,
      count: unarchived.length,
      awaiting: unarchived.filter(
        (p) => !p.classification || p.classification.stale,
      ).length,
    },
    funnel,
    leastCoveredStage,
    prompts: rows
      .filter(
        (p) =>
          p.archived === input.archived &&
          (input.tag === undefined || p.topic === input.tag) &&
          (input.priority === undefined || p.priority === input.priority) &&
          (input.health === undefined ||
            p.classification?.health === input.health),
      )
      .map((p) => {
        const m = metricsByPrompt.get(p.id);
        return {
          promptId: p.id,
          text: p.text,
          topic: p.topic,
          paused: p.paused,
          archived: p.archived,
          classification: p.classification,
          priority: p.priority,
          prioritySource: p.prioritySource,
          funnelStage: p.funnelStage,
          funnelSource: p.funnelSource,
          answers: m?.answers ?? 0,
          visibility: m?.visibility ?? null,
          citations: m?.citations ?? 0,
          citationRate: m?.citationRate ?? null,
          avgPosition: m?.avgPosition ?? null,
        };
      }),
  };
}

async function overrideClassification(
  input: OverridePromptClassificationInput,
): Promise<PromptPriority> {
  if (input.priority === undefined && input.funnelStage === undefined)
    throw new AppError("VALIDATION_ERROR", "Set a priority or a funnel stage.");
  const saved = await repo.setUserOverride(input.projectId, input.promptId, {
    priority: input.priority,
    funnelStage: input.funnelStage,
  });
  if (!saved) throw new AppError("NOT_FOUND", "Prompt not found.");
  return toPriority(saved.classification, saved.override);
}

async function bulkAction(
  input: BulkPromptActionInput,
  customer: BillingCustomerContext,
): Promise<{ affected: number; skipped: number }> {
  const { projectId, promptIds, action } = input;
  const config = await AiVisibilityRepository.getConfiguration(projectId);
  const selected = (config?.prompts ?? []).filter((p) =>
    promptIds.includes(p.id),
  );
  if (!config || selected.length !== new Set(promptIds).size)
    throw new AppError("NOT_FOUND", "Prompt not found.");

  if (action === "archive") {
    const { updated } = await saveTracker(
      { projectId, archivePromptIds: selected.map((p) => p.id) },
      customer,
    );
    return { affected: updated, skipped: selected.length - updated };
  }
  if (action === "restore") {
    const archived = selected.filter((p) => p.archived);
    const { created, skipped } = await saveTracker(
      {
        projectId,
        prompts: archived.map((p) => ({ text: p.text, topic: p.topic })),
      },
      customer,
    );
    return {
      affected: created,
      skipped: skipped + selected.length - archived.length,
    };
  }
  if (selected.some((p) => !p.archived))
    throw new AppError(
      "VALIDATION_ERROR",
      "Archive prompts before deleting them.",
    );
  const affected = await repo.deleteArchivedPrompts(
    config.tracker.id,
    selected.map((p) => p.id),
  );
  return { affected, skipped: selected.length - affected };
}

async function rateAwaitingPrompts(
  input: { projectId: string },
  customer: BillingCustomerContext,
): Promise<{ started: boolean }> {
  if (!hasClassificationModel())
    throw new AppError(
      "VALIDATION_ERROR",
      "Prompt rating needs an AI model key.",
    );
  // A job still running would bill the same prompts twice.
  if (await hasRecentGrowthJob(input.projectId, "promptClassification"))
    return { started: false };
  return {
    started: await startPromptClassification(input.projectId, customer),
  };
}

export const PromptIntelligenceService = {
  getPromptIntelligence,
  overrideClassification,
  bulkAction,
  rateAwaitingPrompts,
} as const;
