import type {
  GrowthActionStatus,
  GrowthActionType,
} from "@/types/schemas/growthActions";

type ActionNextStep = {
  kind: GrowthActionType;
  /** Only a registered tool; null when no tool can do the step yet. */
  tool: "generate_article" | "optimize_content" | null;
  effect: string;
  requiresConfirmation: boolean;
};

const ACTIVE_STATUSES: GrowthActionStatus[] = ["open", "in_progress"];

/** The read-only hint for what to do next; nothing here runs the step. */
export function nextStepFor(action: {
  type: GrowthActionType;
  status: GrowthActionStatus;
  contentItemId: string | null;
}): ActionNextStep | null {
  const { type, status } = action;
  if (type === "other") return null;
  const step = (effect: string, tool: ActionNextStep["tool"] = null) => ({
    kind: type,
    tool,
    effect,
    requiresConfirmation: tool !== null,
  });

  if (status === "proposed") return step("Keep this action first.");
  if (!ACTIVE_STATUSES.includes(status)) return null;

  if (type === "content" || type === "optimize") {
    if (action.contentItemId) return step("Continue in the linked content.");
    return type === "content"
      ? step("Write the article. This uses credits.", "generate_article")
      : step("Rewrite the page. This uses credits.", "optimize_content");
  }
  return step("Follow the steps, then mark the action done.");
}
