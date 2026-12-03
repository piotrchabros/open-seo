import { exportRows } from "@/client/lib/exportRows";
import {
  EFFORT_LABELS,
  memberName,
  OPPORTUNITY_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from "./labels";
import type { ActionRow } from "./queries";

export function exportActions(
  rows: ActionRow[],
  members: { userId: string; name: string; email: string }[] | undefined,
) {
  return exportRows({
    format: "csv",
    feature: "growth-actions",
    filename: "actions",
    headers: [
      "Title",
      "Type",
      "Status",
      "Theme",
      "Opportunity",
      "Effort",
      "Score",
      "Assignee",
      "Due date",
      "Reason",
      "Notes",
      "Detected",
    ],
    rows: rows.map((row) => [
      row.title,
      TYPE_LABELS[row.type],
      STATUS_LABELS[row.status],
      row.theme,
      OPPORTUNITY_LABELS[row.opportunity],
      EFFORT_LABELS[row.effort],
      row.score,
      row.assigneeUserId ? memberName(members, row.assigneeUserId) : null,
      row.dueDate,
      row.reason,
      row.labels.join("; "),
      row.detectedAt ?? null,
    ]),
  });
}
