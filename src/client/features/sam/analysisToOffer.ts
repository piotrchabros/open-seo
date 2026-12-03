import { parseDbTimestamp } from "@/client/lib/db-timestamp";
import type { GrowthAnalysisHistoryRow } from "@/types/schemas/growthAnalysis";

/**
 * The newest finished analysis, unless a chat was used after it finished.
 * `history` is newest first.
 */
export function analysisToOffer(
  history: Pick<
    GrowthAnalysisHistoryRow,
    "id" | "status" | "createdAt" | "completedAt"
  >[],
  sessions: { updatedAt: string }[],
) {
  const newest = history.find(
    ({ status }) => status === "completed" || status === "partial",
  );
  if (!newest) return undefined;
  const finishedAt = parseDbTimestamp(newest.completedAt ?? newest.createdAt);
  return sessions.every(
    ({ updatedAt }) => parseDbTimestamp(updatedAt) < finishedAt,
  )
    ? newest
    : undefined;
}
