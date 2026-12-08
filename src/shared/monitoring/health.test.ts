import { describe, expect, it } from "vitest";
import { computeHealth } from "./health";

const ALL = [
  "technical",
  "rankings",
  "traffic",
  "backlinks",
  "performance",
  "ai_visibility",
] as const;

describe("computeHealth", () => {
  it("weights area scores", () => {
    // technical 100 − 35 = 65 (weight 25), others 100: (65×25 + 100×75) / 100
    const h = computeHealth({ technical: { critical: 1, warning: 0 } }, ALL);
    expect(h.score).toBe(91);
  });

  it("renormalizes over covered areas only", () => {
    const h = computeHealth({ rankings: { critical: 0, warning: 2 } }, [
      "technical",
      "rankings",
    ]);
    // (100×25 + 80×20) / 45
    expect(h.score).toBe(91);
    expect(h.areas.traffic).toBeUndefined();
  });

  it("caps at 59 while a key-page critical incident is open", () => {
    const h = computeHealth({}, ALL, "inc-1");
    expect(h).toMatchObject({ score: 59, capIncidentId: "inc-1" });
  });
});
