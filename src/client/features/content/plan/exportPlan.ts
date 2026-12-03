import { exportRows } from "@/client/lib/exportRows";
import type { ContentPlanItem } from "@/types/schemas/contentPlan";
import { PLAN_STATUS_LABELS, RECOMMENDATION_LABELS } from "./labels";

export function exportPlanCsv(
  rows: ContentPlanItem[],
  authorName: (userId: string) => string,
) {
  return exportRows({
    format: "csv",
    feature: "content-plan",
    filename: "content-plan",
    headers: [
      "Topic",
      "Author",
      "Due date",
      "Placed by",
      "Status",
      "Recommendation",
      "Score",
      "Target URL",
      "Publication URL",
      "Published",
    ],
    rows: rows.map((row) => [
      row.topic,
      row.authorUserId ? authorName(row.authorUserId) : null,
      row.dueDate,
      row.placedBy === "user" ? "Set by hand" : "Automatic",
      PLAN_STATUS_LABELS[row.status],
      RECOMMENDATION_LABELS[row.recommendation],
      row.score,
      row.targetUrl,
      row.publicationUrl,
      row.publishedAt,
    ]),
  });
}
