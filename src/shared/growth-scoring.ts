import type {
  EffortLevel,
  OpportunityLevel,
} from "@/types/schemas/growthActions";

const NEUTRAL = 0.5;
const EFFORT_FACTOR: Record<EffortLevel, number> = {
  small: 1,
  medium: 0.85,
  large: 0.7,
};
const LEVEL_RANK: Record<OpportunityLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

type ScoreFactors = {
  demand: number | null;
  gap: number | null;
  business: number | null;
  smallSample: boolean;
  effort: EffortLevel;
};

/**
 * Rule-based ranking of one action. Factors are 0..1; a missing one counts as
 * neutral and lowers confidence instead of zeroing the score. Pure: the same
 * input always gives the same output.
 */
export function scoreAction(f: ScoreFactors): {
  score: number;
  opportunity: OpportunityLevel;
  confidence: number;
} {
  const missing = [f.demand, f.gap, f.business].filter(
    (v) => v === null,
  ).length;
  let confidence = 1 - 0.2 * missing;
  if (f.smallSample) confidence *= 0.6;
  confidence = Math.max(0.2, confidence);

  const value =
    0.4 * (f.demand ?? NEUTRAL) +
    0.3 * (f.gap ?? NEUTRAL) +
    0.3 * (f.business ?? NEUTRAL);
  const opportunityValue = value * (0.6 + 0.4 * confidence);
  const opportunity: OpportunityLevel =
    opportunityValue >= 0.6
      ? "high"
      : opportunityValue >= 0.35
        ? "medium"
        : "low";

  return {
    score: Math.round(100 * opportunityValue * EFFORT_FACTOR[f.effort]),
    opportunity,
    confidence,
  };
}

/** True when the opportunity level went up by at least one full level. */
export function opportunityRose(
  from: OpportunityLevel,
  to: OpportunityLevel,
): boolean {
  return LEVEL_RANK[to] > LEVEL_RANK[from];
}
