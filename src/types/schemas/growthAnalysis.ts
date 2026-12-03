import type {
  GrowthActionStatus,
  GrowthActionType,
  OpportunityLevel,
} from "@/types/schemas/growthActions";

export const ANALYSIS_TRIGGERS = ["manual", "scheduled"] as const;
export const ANALYSIS_STATUSES = [
  "queued",
  "running",
  "completed",
  "partial",
  "interrupted",
  "skipped",
] as const;
export const ANALYSIS_SOURCES = [
  "ai_visibility",
  "search_console",
  "analytics",
  "rank_tracking",
  "audit",
  "readiness",
  "schema",
  "indexing",
  "cited_pages",
  "brand_analysis",
  "bot_traffic",
  "content_topics",
] as const;
export const ANALYSIS_INPUT_STATUSES = [
  "used",
  "empty",
  "missing",
  "failed",
] as const;
export const ANALYSIS_OUTCOMES = ["new", "returned", "existing"] as const;
export const ANALYSIS_TEXT_SOURCES = ["rule", "model"] as const;
export const ANALYSIS_SKIP_REASONS = [
  "already_running",
  "over_cap",
  "insufficient_credits",
  "start_failed",
] as const;

export type AnalysisSource = (typeof ANALYSIS_SOURCES)[number];
export type AnalysisInputStatus = (typeof ANALYSIS_INPUT_STATUSES)[number];
export type AnalysisOutcome = (typeof ANALYSIS_OUTCOMES)[number];
export type AnalysisTextSource = (typeof ANALYSIS_TEXT_SOURCES)[number];

export type AnalysisInput = {
  source: AnalysisSource;
  status: AnalysisInputStatus;
  rowCount: number | null;
  fromDate: string | null;
  toDate: string | null;
};

export type GrowthAnalysisAction = {
  actionId: string;
  rank: number;
  topStep: number | null;
  outcome: AnalysisOutcome;
  title: string;
  score: number;
  opportunity: OpportunityLevel;
  textSource: AnalysisTextSource;
  status: GrowthActionStatus;
  type: GrowthActionType;
};
