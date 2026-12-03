import type { StoredPlanItem } from "@/server/features/content-plan/types";
import { isLive } from "@/server/features/growth-actions/services/contentFindings";
import type { ContentPlanItem, PlanStatus } from "@/types/schemas/contentPlan";

function planStatusOf({
  actionStatus,
  contentItemId,
  itemStatus,
}: StoredPlanItem): PlanStatus {
  if (actionStatus === "dismissed") return "dropped";
  if (
    isLive(itemStatus) ||
    actionStatus === "done" ||
    actionStatus === "measured"
  )
    return "published";
  if (itemStatus === "ready") return "ready";
  if (contentItemId || actionStatus === "in_progress") return "writing";
  return "planned";
}

export function toPlanItem(row: StoredPlanItem): ContentPlanItem {
  return {
    id: row.id,
    topicId: row.topicId,
    topic: row.topic,
    score: row.score,
    recommendation: row.recommendation,
    targetUrl: row.targetUrl,
    authorUserId: row.authorUserId,
    dueDate: row.dueDate,
    placedBy: row.placedBy,
    status: planStatusOf(row),
    actionId: row.actionId,
    contentItemId: row.contentItemId,
    publicationUrl: row.publicationUrl,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
