import type {
  ActionCandidate,
  CandidateEvidence,
} from "@/server/features/growth-actions/types";
import { KEY_PAGE_BUSINESS } from "@/server/features/growth-actions/services/auditFindings";
import type { AnalysisInput } from "@/types/schemas/growthAnalysis";

export const DAY_MS = 86_400_000;
export const ANALYSIS_WINDOW_DAYS = 28;

/** What one reader found: its input row, its candidates, every source it judged. */
export type Collected = {
  input: AnalysisInput;
  candidates: ActionCandidate[];
  /** Every source key over the threshold, also those beyond the candidate limit. */
  reported: string[];
  /**
   * Source key prefixes this read can judge in full: a stored key with such a
   * prefix that is not reported is gone. Empty after a failed or partial read.
   */
  judged: string[];
  /** Source keys whose problem this read measured and found solved. Absent proves nothing. */
  cleared?: string[];
  /** urlKey -> business factor from analytics. */
  rates?: Record<string, number>;
};

export type CollectContext = { now: string; rates: Record<string, number> };

/** The business factor of a page: a key page, or its key event rate, or the higher of both. */
export function pageBusiness(
  urlKey: string,
  keyPageKeys: Set<string>,
  rates: CollectContext["rates"],
): number | null {
  const rate = rates[urlKey];
  return keyPageKeys.has(urlKey)
    ? Math.max(KEY_PAGE_BUSINESS, rate ?? 0)
    : (rate ?? null);
}

/**
 * An open analysis signal as an action candidate. Evidence keys become
 * `<sourceKey>:<name>`, so the same signal keeps the same keys across runs.
 */
export function signalCandidate(input: {
  sourceKey: `signal:${string}`;
  seenAt: string;
  label: string;
  action: Pick<
    ActionCandidate,
    | "dedupeKey"
    | "type"
    | "theme"
    | "title"
    | "reason"
    | "steps"
    | "effort"
    | "factors"
    | "smallSample"
    | "targets"
  >;
  evidence: Omit<CandidateEvidence, "sourceKey" | "position">[];
}): ActionCandidate {
  const { sourceKey } = input;
  return {
    ...input.action,
    sources: [
      {
        sourceKey,
        kind: "analysis_signal",
        state: "open",
        closedAs: null,
        label: input.label,
        seenAt: input.seenAt,
        contentRecommendationId: null,
        schemaRecommendationId: null,
        auditId: null,
        issueType: null,
        citedPageId: null,
      },
    ],
    evidence: input.evidence.map((row, position) => ({
      ...row,
      evidenceKey: `${sourceKey}:${row.evidenceKey}`,
      sourceKey,
      position,
    })),
  };
}
