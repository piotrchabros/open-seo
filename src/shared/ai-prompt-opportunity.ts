/** What one live Google AI Overview check found. */
export interface AiOverviewCheck {
  overviewShown: boolean;
  ownMentioned: boolean;
  ownCited: boolean;
  competitorsMentioned: number;
  competitorsCited: number;
}

export interface AiPromptScore {
  prompt: string;
  score: number | null;
  overviewShown: boolean | null;
  ownMentioned: boolean | null;
  ownCited: boolean | null;
  competitorsMentioned: number | null;
  competitorsCited: number | null;
}

// Score weights, integer 0-100. An AI Overview that exists is the main signal,
// then Google demand, then how contested the answer is, then how absent we are.
const OVERVIEW_POINTS = 40;
const MAX_VOLUME_POINTS = 30;
const COMPETITOR_POINTS_EACH = 5;
const MAX_COMPETITOR_POINTS = 20;
const OWN_ABSENT_POINTS = 10;
const OWN_MENTIONED_POINTS = 5;
// Without an overview a prompt only keeps a third of its volume points (0-10).
const NO_OVERVIEW_VOLUME_DIVISOR = 3;

function scoreCheck(
  check: AiOverviewCheck,
  searchVolume: number | null,
  maxVolume: number,
): number {
  const volumePoints =
    searchVolume !== null && searchVolume > 0 && maxVolume > 0
      ? (MAX_VOLUME_POINTS * Math.log(1 + searchVolume)) /
        Math.log(1 + maxVolume)
      : 0;
  if (!check.overviewShown) {
    return Math.round(volumePoints / NO_OVERVIEW_VOLUME_DIVISOR);
  }
  const competitorPoints = Math.min(
    MAX_COMPETITOR_POINTS,
    COMPETITOR_POINTS_EACH *
      (check.competitorsMentioned + check.competitorsCited),
  );
  let ownPoints = OWN_ABSENT_POINTS;
  if (check.ownCited) ownPoints = 0;
  else if (check.ownMentioned) ownPoints = OWN_MENTIONED_POINTS;
  return Math.round(
    OVERVIEW_POINTS + volumePoints + competitorPoints + ownPoints,
  );
}

/** Scores and sorts best-first; unchecked last; ties keep input order. */
export function rankAiPromptOpportunities(
  candidates: {
    prompt: string;
    searchVolume: number | null;
    check: AiOverviewCheck | null;
  }[],
): AiPromptScore[] {
  const maxVolume = Math.max(0, ...candidates.map((c) => c.searchVolume ?? 0));
  const scored: AiPromptScore[] = candidates.map(
    ({ prompt, searchVolume, check }) => {
      if (!check) {
        return {
          prompt,
          score: null,
          overviewShown: null,
          ownMentioned: null,
          ownCited: null,
          competitorsMentioned: null,
          competitorsCited: null,
        } satisfies AiPromptScore;
      }
      return {
        prompt,
        score: scoreCheck(check, searchVolume, maxVolume),
        overviewShown: check.overviewShown,
        ownMentioned: check.ownMentioned,
        ownCited: check.ownCited,
        competitorsMentioned: check.competitorsMentioned,
        competitorsCited: check.competitorsCited,
      } satisfies AiPromptScore;
    },
  );
  // `scored` is a fresh array and sort is stable, so ties keep input order.
  // oxlint-disable-next-line unicorn/no-array-sort -- lib is ES2022, no toSorted
  return scored.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
