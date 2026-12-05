import { describe, expect, it } from "vitest";
import {
  rankAiPromptOpportunities,
  type AiOverviewCheck,
} from "./ai-prompt-opportunity";

const overview = (
  overrides: Partial<AiOverviewCheck> = {},
): AiOverviewCheck => ({
  overviewShown: true,
  ownMentioned: false,
  ownCited: false,
  competitorsMentioned: 0,
  competitorsCited: 0,
  ...overrides,
});

describe("rankAiPromptOpportunities", () => {
  it("ranks by contest, volume and own presence, unchecked last, without NaN at zero volume", () => {
    const ranked = rankAiPromptOpportunities([
      { prompt: "unchecked", searchVolume: 5000, check: null },
      {
        prompt: "no overview",
        searchVolume: 5000,
        check: overview({ overviewShown: false }),
      },
      {
        prompt: "own cited",
        searchVolume: 5000,
        check: overview({
          ownMentioned: true,
          ownCited: true,
          competitorsMentioned: 2,
          competitorsCited: 1,
        }),
      },
      {
        prompt: "best",
        searchVolume: 5000,
        check: overview({ competitorsMentioned: 2, competitorsCited: 1 }),
      },
      { prompt: "tie a", searchVolume: null, check: overview() },
      { prompt: "tie b", searchVolume: null, check: overview() },
    ]);

    expect(ranked.map((r) => r.prompt)).toEqual([
      "best",
      "own cited",
      "tie a",
      "tie b",
      "no overview",
      "unchecked",
    ]);
    expect(ranked[0]?.score).toBe(95);
    expect(ranked[1]?.score).toBe(85);
    expect(ranked[4]?.score).toBe(10);
    expect(ranked[5]).toEqual({
      prompt: "unchecked",
      score: null,
      overviewShown: null,
      ownMentioned: null,
      ownCited: null,
      competitorsMentioned: null,
      competitorsCited: null,
    });

    const [noVolume] = rankAiPromptOpportunities([
      { prompt: "p", searchVolume: 0, check: overview() },
    ]);
    expect(noVolume?.score).toBe(50);
  });
});
