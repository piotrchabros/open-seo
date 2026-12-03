import type { z } from "zod";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ContentService } from "@/server/features/content/services/ContentService";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type { ActionActor } from "@/server/features/growth-actions/types";
import { AppError } from "@/server/lib/errors";
import type { saveContentStepSchema } from "@/types/schemas/content";
import { startActionContent } from "./actionSteps";

/**
 * Starts an action's article or rewrite and queues its generation. The item is
 * never deleted on a later refusal: a concurrent call may share it with a paid
 * job queued, and the same call resumes it.
 */
export async function generateActionContent(input: {
  customer: BillingCustomerContext & { projectId: string };
  actionId: string;
  /** Fixed by the calling tool. */
  type: "content" | "optimize";
  actor: ActionActor;
  documentIds?: string[];
  style?: z.infer<typeof saveContentStepSchema>["style"];
}): Promise<{ itemId: string; estimatedCredits: number | null }> {
  const { customer, actionId, type, actor, documentIds, style } = input;
  const { projectId, organizationId } = customer;

  const [action] = await GrowthActionRepository.listActions(
    projectId,
    actionId,
  );
  if (!action) throw new AppError("NOT_FOUND", "Action not found.");
  if (action.type !== type)
    throw new AppError(
      "VALIDATION_ERROR",
      action.type === "content"
        ? "This action writes a new article; use generate_article."
        : action.type === "optimize"
          ? "This action rewrites an existing page; use optimize_content."
          : "This action has no content to generate.",
    );
  // startActionContent skips this check when an item is already linked.
  if (action.status !== "open" && action.status !== "in_progress")
    throw new AppError(
      "CONFLICT",
      `This action needs to be open; it is ${action.status}.`,
    );

  // Key, credits and allowance, before anything is created or a page fetched.
  await ContentService.assertCanGenerate(customer);

  const { itemId } = await startActionContent({ customer, actionId, actor });
  // Also takes over a dead generation.
  const item = await ContentService.getItem({
    projectId,
    organizationId,
    itemId,
  });
  // Before the steps below, so a running job's sources are not replaced.
  if (item.generationStatus === "queued" || item.generationStatus === "running")
    throw new AppError("CONFLICT", "This article is already being generated.");
  const untouchedStatus = type === "content" ? "brief" : "draft";
  if (
    item.status !== untouchedStatus ||
    item.versions.some((v) => v.kind === "generated" || v.kind === "edited")
  )
    throw new AppError(
      "CONFLICT",
      "This article is already written; use get_content_item to read it or update_content_item to change it.",
    );

  if (documentIds?.length)
    await ContentService.saveStep({
      customer,
      itemId,
      step: "knowledge",
      documentIds,
    });
  if (style)
    await ContentService.saveStep({ customer, itemId, step: "style", style });

  await ContentService.generateArticle({ customer, itemId });
  return { itemId, estimatedCredits: item.estimatedCredits };
}
