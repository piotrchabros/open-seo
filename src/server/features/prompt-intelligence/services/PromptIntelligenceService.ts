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
} from "@/shared/prompt-intelligence";
import type {
  BulkPromptActionInput,
  OverridePromptClassificationInput,
  PromptIntelligenceInput,
} from "@/types/schemas/promptIntelligence";
import {
  PromptClassificationRepository as repo,
  type ClassificationRow,
} from "../repositories/PromptClassificationRepository";
import { hasClassificationModel } from "./promptClassificationJob";

function toClassification(
  row: ClassificationRow,
  promptCreatedAt: string,
): PromptClassification {
  return {
    priority: row.priority,
    prioritySource: row.prioritySource,
    health: row.health,
    healthFactor: row.healthFactor,
    fit: row.fit,
    funnelStage: row.funnelStage,
    funnelSource: row.funnelSource,
    classifiedAt: row.classifiedAt,
    stale: row.classifiedAt < promptCreatedAt,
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
    classification: prompt.classification
      ? toClassification(prompt.classification, prompt.createdAt)
      : null,
  }));

  // The summary and funnel cover every unarchived prompt, whatever the filters.
  const unarchived = rows.filter((p) => !p.archived);
  const rated = unarchived.flatMap((p) =>
    p.classification ? [{ topic: p.topic, ...p.classification }] : [],
  );
  const health = { healthy: 0, average: 0, weak: 0 };
  const fit = { fits: 0, partial: 0, off_profile: 0 };
  const factors = new Map<HealthFactor, number>();
  const funnel: PromptIntelligence["funnel"] = {};
  const stageTotals = emptyStages();
  let prioritySum = 0;
  for (const r of rated) {
    prioritySum += r.priority;
    health[r.health]++;
    fit[r.fit]++;
    if (r.healthFactor)
      factors.set(r.healthFactor, (factors.get(r.healthFactor) ?? 0) + 1);
    funnel[r.topic] ??= emptyStages();
    funnel[r.topic][r.funnelStage]++;
    stageTotals[r.funnelStage]++;
  }
  let topFactor: HealthFactor | null = null;
  for (const [factor, n] of factors)
    if (!topFactor || n > (factors.get(topFactor) ?? 0)) topFactor = factor;
  let leastCoveredStage: FunnelStage | null = null;
  if (rated.length > 0)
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
        rated.length > 0
          ? Math.round((prioritySum / rated.length) * 10) / 10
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
          (input.priority === undefined ||
            p.classification?.priority === input.priority) &&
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
): Promise<PromptClassification> {
  if (input.priority === undefined && input.funnelStage === undefined)
    throw new AppError("VALIDATION_ERROR", "Set a priority or a funnel stage.");
  const config = await AiVisibilityRepository.getConfiguration(input.projectId);
  const prompt = config?.prompts.find((p) => p.id === input.promptId);
  if (!prompt) throw new AppError("NOT_FOUND", "Prompt not found.");
  const row = await repo.setUserOverride(input.projectId, input.promptId, {
    priority: input.priority,
    funnelStage: input.funnelStage,
  });
  if (!row)
    throw new AppError(
      "VALIDATION_ERROR",
      "Wait for this prompt to be rated before overriding it.",
    );
  return toClassification(row, prompt.createdAt);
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

export const PromptIntelligenceService = {
  getPromptIntelligence,
  overrideClassification,
  bulkAction,
} as const;
