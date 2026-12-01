import type { AiEngine } from "@/shared/ai-visibility";

export interface AiSentimentSplit {
  positive: number;
  neutral: number;
  negative: number;
  unassessed: number;
}
/** Own-brand citations (answered AND cited) by assessed quality. */
export interface AiCitationQualitySplit {
  primary: number;
  supporting: number;
  passing: number;
  /** Cited, with no assessment or an assessment of "none". */
  unassessed: number;
}
export interface AiBrandRank {
  /** 1 = best. */
  position: number;
  brands: number;
}
export interface AiVisibilityMetricRow {
  key: string;
  label: string;
  engine?: AiEngine;
  topic?: string;
  promptId?: string;
  /** byTopic only. */
  promptCount?: number;
  answers: number;
  mentions: number;
  citations: number;
  /** % 0-100, 1 decimal. */
  visibility: number | null;
  /** % 0-100, 1 decimal. */
  reachIndex: number | null;
  /** 1 = best, 1 decimal. */
  avgPosition: number | null;
  /** % */
  citationRate: number | null;
  sentiment: AiSentimentSplit;
  citationQuality: AiCitationQualitySplit;
}
export interface AiVisibilityMetrics {
  from: string;
  to: string;
  engines: AiEngine[];
  overall: AiVisibilityMetricRow;
  brandRank: AiBrandRank | null;
  byEngine: AiVisibilityMetricRow[];
  byTopic: AiVisibilityMetricRow[];
  byPrompt: AiVisibilityMetricRow[];
  excludedAnswers: number;
  runs: number;
  weights: { source: string; asOf: string };
}
export interface AiPromptMover {
  promptId: string;
  text: string;
  topic: string;
  before: number;
  after: number;
  delta: number;
}
export interface AiVisibilityMovers {
  eligible: boolean;
  reason?: "min_7_days" | "no_previous_runs";
  current?: { from: string; to: string };
  previous?: { from: string; to: string };
  movers: AiPromptMover[];
}
/** Inclusive UTC days to a [start, end) window of ISO instants. */
export function aiDayWindow(
  from: string,
  to: string,
): { start: string; end: string; days: number } {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    days: (end.getTime() - start.getTime()) / 86_400_000,
  };
}
