export const PROMPT_HEALTH = ["healthy", "average", "weak"] as const;
export const HEALTH_FACTORS = [
  "too_generic",
  "branded",
  "low_intent",
  "ambiguous",
  "off_profile",
] as const;
export const PROMPT_FIT = ["fits", "partial", "off_profile"] as const;
/** Buyer-journey order; ties for "least covered" resolve to the earliest. */
export const FUNNEL_STAGES = [
  "awareness",
  "consideration",
  "comparison",
  "decision",
] as const;

export type PromptHealth = (typeof PROMPT_HEALTH)[number];
export type HealthFactor = (typeof HEALTH_FACTORS)[number];
export type PromptFit = (typeof PROMPT_FIT)[number];
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export const PRIORITY_LABELS: Record<number, string> = {
  1: "Very low",
  2: "Low",
  3: "Medium",
  4: "High",
  5: "Very high",
};
export const HEALTH_LABELS: Record<PromptHealth, string> = {
  healthy: "Healthy",
  average: "Average",
  weak: "Weak",
};
export const HEALTH_FACTOR_LABELS: Record<HealthFactor, string> = {
  too_generic: "Too generic",
  branded: "Names your brand",
  low_intent: "Low buying intent",
  ambiguous: "Ambiguous",
  off_profile: "Off profile",
};
export const FIT_LABELS: Record<PromptFit, string> = {
  fits: "Fits",
  partial: "Partial fit",
  off_profile: "Off profile",
};
export const FUNNEL_STAGE_LABELS: Record<FunnelStage, string> = {
  awareness: "Awareness",
  consideration: "Consideration",
  comparison: "Comparison",
  decision: "Decision",
};

export type RatingSource = "ai" | "user";

/** The AI rating only. */
export interface PromptClassification {
  health: PromptHealth;
  healthFactor: HealthFactor | null;
  fit: PromptFit;
  classifiedAt: string;
  stale: boolean;
}

/** The person's value over the AI's; null when neither exists. */
export interface PromptPriority {
  priority: number | null;
  prioritySource: RatingSource | null;
  funnelStage: FunnelStage | null;
  funnelSource: RatingSource | null;
}

export interface PromptIntelligenceRow extends PromptPriority {
  promptId: string;
  text: string;
  topic: string;
  paused: boolean;
  archived: boolean;
  classification: PromptClassification | null;
  answers: number;
  visibility: number | null;
  citations: number;
  citationRate: number | null;
  avgPosition: number | null;
}

export interface PromptIntelligence {
  ratingsAvailable: boolean;
  summary: {
    /** Average priority, one decimal. */
    priority: number | null;
    health: {
      healthy: number;
      average: number;
      weak: number;
      topFactor: HealthFactor | null;
    };
    fit: { fits: number; partial: number; off_profile: number };
    /** Unarchived prompts. */
    count: number;
    awaiting: number;
  };
  /** topic -> stage -> prompt count, unarchived prompts with any funnel stage (AI or user). */
  funnel: Record<string, Record<FunnelStage, number>>;
  leastCoveredStage: FunnelStage | null;
  /** After filters. */
  prompts: PromptIntelligenceRow[];
}
