import { z } from "zod";
import {
  growthProjectSchema,
  type ACTION_RETURN_REASONS,
  type EffortLevel,
  type GrowthActionStatus,
  type GrowthActionType,
  type OpportunityLevel,
} from "@/types/schemas/growthActions";
import type { TopicBuildPartialReason } from "@/types/schemas/contentPlan";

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

export type AnalysisTrigger = (typeof ANALYSIS_TRIGGERS)[number];
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];
export type AnalysisSource = (typeof ANALYSIS_SOURCES)[number];
export type AnalysisInputStatus = (typeof ANALYSIS_INPUT_STATUSES)[number];
export type AnalysisOutcome = (typeof ANALYSIS_OUTCOMES)[number];
export type AnalysisTextSource = (typeof ANALYSIS_TEXT_SOURCES)[number];
export type AnalysisSkipReason = (typeof ANALYSIS_SKIP_REASONS)[number];

export type AnalysisInput = {
  source: AnalysisSource;
  status: AnalysisInputStatus;
  rowCount: number | null;
  fromDate: string | null;
  toDate: string | null;
};

export type GrowthAnalysisEstimate = {
  costUsd: number;
  costCredits: number | null;
  modelAvailable: boolean;
  sources: AnalysisSource[];
  missing: { source: AnalysisSource; label: string; adds: string }[];
  activeAnalysisId: string | null;
};

export type GrowthAnalysisSummaryRow = {
  id: string;
  trigger: AnalysisTrigger;
  status: AnalysisStatus;
  createdAt: string;
  completedAt: string | null;
  estimatedCostUsd: number;
  actualCostUsd: number;
  partialReason: TopicBuildPartialReason | null;
  skipReason: AnalysisSkipReason | null;
  error: string | null;
};

export type GrowthAnalysisHistoryRow = GrowthAnalysisSummaryRow & {
  sourcesUsed: AnalysisSource[];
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
  // Live values of the action, not a snapshot from the run.
  reason: string;
  effort: EffortLevel;
  smallSample: boolean;
  returnReason: (typeof ACTION_RETURN_REASONS)[number] | null;
};

export type GrowthAnalysisResult = {
  analysis: GrowthAnalysisSummaryRow & {
    capUsd: number;
    summary: string | null;
    summarySource: AnalysisTextSource | null;
    startedAt: string | null;
  };
  inputs: (AnalysisInput & { label: string; adds: string })[];
  actions: GrowthAnalysisAction[];
};

export const startGrowthAnalysisSchema = growthProjectSchema.extend({
  maxCostUsd: z.number().min(0).max(100),
});
export const resumeGrowthAnalysisSchema = startGrowthAnalysisSchema.extend({
  analysisId: z.string().min(1),
});
export const growthAnalysisQuerySchema = growthProjectSchema.extend({
  analysisId: z.string().min(1).optional(),
});
