import { exportRows } from "@/client/lib/exportRows";
import type { ContentTopicRow } from "@/types/schemas/contentPlan";
import {
  PLAN_STATUS_LABELS,
  RECOMMENDATION_LABELS,
  SOURCE_LABELS,
  TOPIC_STATUS_LABELS,
  topicIntentLabel,
} from "./labels";

export function exportTopicsCsv(rows: ContentTopicRow[]) {
  return exportRows({
    format: "csv",
    feature: "content-topics",
    filename: "content-topics",
    headers: [
      "Topic",
      "Status",
      "Plan status",
      "Due date",
      "Recommendation",
      "Score",
      "Main keyword",
      "Keywords",
      "Intent",
      "Target URL",
      "Estimated volume",
      "Keywords without volume",
      "Volume fetched",
      "Difficulty",
      "Search Console clicks",
      "Search Console impressions",
      "Search Console position",
      "Search Console from",
      "Search Console to",
      "Sources",
      "Cannibalized",
    ],
    rows: rows.map((row) => [
      row.name,
      TOPIC_STATUS_LABELS[row.status],
      row.plan ? PLAN_STATUS_LABELS[row.plan.status] : null,
      row.plan?.dueDate ?? null,
      RECOMMENDATION_LABELS[row.recommendation],
      // A stored 0 only means that nothing was scored yet.
      row.reasonKey === "not_scored" ? null : row.score,
      row.mainKeyword,
      row.keywordCount,
      topicIntentLabel(row),
      row.targetUrl,
      row.volume,
      row.keywordsWithoutVolume,
      row.volumeFetchedAt,
      row.difficulty,
      row.searchClicks,
      row.searchImpressions,
      row.position,
      row.searchFrom,
      row.searchTo,
      row.sources
        .map((s) =>
          [SOURCE_LABELS[s.source], s.detail, s.collectedAt.slice(0, 10)]
            .filter(Boolean)
            .join(" "),
        )
        .join("; "),
      row.cannibalized ? "Yes" : "No",
    ]),
  });
}
