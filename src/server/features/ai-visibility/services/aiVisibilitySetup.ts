import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { PromptClassificationRepository } from "@/server/features/prompt-intelligence/repositories/PromptClassificationRepository";
import { startPromptClassification } from "@/server/features/prompt-intelligence/services/promptClassificationJob";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import type { SaveAiTrackerInput } from "@/types/schemas/ai-visibility";
import { projectPatch } from "./aiVisibilityMutation";
import { getTracker } from "./aiVisibilityState";

/** Creates or edits tracking. A new tracker starts weekly, first check a week out. */
export async function saveTracker(
  input: SaveAiTrackerInput,
  customer: BillingCustomerContext,
) {
  const { projectId, ...patch } = input;
  const current = await repo.getConfiguration(projectId);
  const { rows, edits, created, updated, skipped } = await projectPatch(
    projectId,
    patch,
    current,
  );
  await PromptClassificationRepository.saveConfigurationWithOverrides(
    rows,
    edits,
  );
  if (created > 0) await startPromptClassification(projectId, customer);
  return { state: await getTracker({ projectId }), created, updated, skipped };
}
