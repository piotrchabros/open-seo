import { z } from "zod";
import type { AiEngine } from "@/shared/ai-visibility";
import type { ErrorCode } from "@/shared/error-codes";

export const BRAND_ANALYSIS_RUN_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const;

export type BrandAnalysisRunStatus =
  (typeof BRAND_ANALYSIS_RUN_STATUSES)[number];

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("YYYY-MM-DD (UTC day, inclusive)");

export const startBrandAnalysisSchema = z.object({
  projectId: z.string().min(1),
  from: isoDay.optional(),
  to: isoDay.optional(),
});

export const getBrandAnalysisSchema = z.object({
  projectId: z.string().min(1),
  runId: z.string().min(1).optional(),
});

export type BrandGapSeverity = "critical" | "moderate" | "low";

export function gapSeverity(gapPct: number): BrandGapSeverity | null {
  if (gapPct > 66) return "critical";
  if (gapPct >= 33) return "moderate";
  if (gapPct > 0) return "low";
  return null;
}

export type BrandAnalysisRunSummary = {
  id: string;
  status: BrandAnalysisRunStatus;
  windowStart: string;
  windowEnd: string;
  answersAnalysed: number | null;
  createdAt: string;
  completedAt: string | null;
  /** Whether the consistency audit ran. False: skipped (credits ran out, or no project context to compare against). Null: not finished, failed, or run before this was recorded. */
  consistencyAudited: boolean | null;
  /** Why a failed run failed; null otherwise or before this was recorded. */
  error: ErrorCode | null;
};

export type BrandGapSeverityPoint = {
  runId: string;
  createdAt: string;
  critical: number;
  moderate: number;
  low: number;
};

/** Shares are 0..1 of that day's own-brand mentions. */
export type BrandSentimentPoint = {
  day: string;
  mentions: number;
  positive: number;
  neutral: number;
  negative: number;
};

export type BrandAnalysisTopicView = {
  id: string;
  topic: string;
  promptCount: number;
  leaderName: string;
  leaderDomain: string;
  leaderEngines: number;
  enginesTotal: number;
  leaderAvgPosition: number | null;
  gapPct: number;
  severity: BrandGapSeverity | null;
  whyLeaderWins: string | null;
  whyWeMiss: string | null;
  evidenceCount: number;
};

export type BrandAnalysisStatementView = {
  id: string;
  observationId: string;
  promptId: string;
  engine: AiEngine;
  prompt: string;
  statement: string;
  conflictsWith: string;
  conflictsWithLabel: string;
  explanation: string;
};

export type BrandAnalysisView = {
  usage: { used: number; limit: number | null; resetsAt: string };
  /** Newest first. */
  runs: BrandAnalysisRunSummary[];
  /** The requested run, else the latest. */
  run: BrandAnalysisRunSummary | null;
  /** Completed runs, oldest first. */
  gapsBySeverity: BrandGapSeverityPoint[];
  /** Empty when there is no sentiment data. */
  sentimentTrend: BrandSentimentPoint[];
  /** True when an analysed answer in the run's window names the brand. False: the sentiment and consistency panels have no data. */
  brandMentioned: boolean;
  counts: {
    topics: number;
    uniqueLeaders: number;
    gaps: number;
    statements: number;
  };
  /** Largest gap first. */
  topics: BrandAnalysisTopicView[];
  statements: BrandAnalysisStatementView[];
};

export type BrandGapEvidenceAnswer = {
  observationId: string;
  promptId: string;
  prompt: string;
  engine: AiEngine;
  collectedAt: string | null;
  answerMarkdown: string | null;
};

export type BrandAnalysisEstimate = {
  from: string;
  to: string;
  answers: number;
  topics: number;
  estimatedCredits: number | null;
  estimatedSeconds: number;
};

export const brandGapEvidenceSchema = z.object({
  projectId: z.string().min(1),
  topicId: z.string().min(1),
});

export const createGapRecommendationSchema = z.object({
  projectId: z.string().min(1),
  topicId: z.string().min(1),
  gapPct: z.number().min(0).max(100),
});

export const brandAnalysisSearchSchema = z.object({
  run: z.string().optional(),
});
