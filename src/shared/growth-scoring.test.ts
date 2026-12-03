import { describe, expect, it } from "vitest";
import { opportunityRose, scoreAction } from "./growth-scoring";

const base = {
  demand: 0.5,
  gap: 0.5,
  business: 0.5,
  smallSample: false,
  effort: "small",
} as const;

describe("scoreAction", () => {
  it("is deterministic", () => {
    expect(scoreAction(base)).toEqual(scoreAction({ ...base }));
  });

  it("treats a missing factor as neutral and lowers confidence", () => {
    const missing = scoreAction({ ...base, demand: null });
    expect(missing.score).toBe(46);
    expect(missing.confidence).toBeCloseTo(0.8);
    expect(missing.confidence).toBeLessThan(scoreAction(base).confidence);
  });

  it("combines missing factors with a small sample", () => {
    const worst = scoreAction({
      demand: null,
      gap: null,
      business: null,
      smallSample: true,
      effort: "small",
    });
    expect(worst.confidence).toBeCloseTo(0.24);
  });

  it.each([
    ["demand", { demand: 0.9 }],
    ["gap", { gap: 0.9 }],
    ["business", { business: 0.9 }],
  ] as const)("a higher %s raises the score", (_name, patch) => {
    expect(scoreAction({ ...base, ...patch }).score).toBeGreaterThan(
      scoreAction(base).score,
    );
  });

  it("higher confidence raises the score", () => {
    expect(scoreAction(base).score).toBeGreaterThan(
      scoreAction({ ...base, smallSample: true }).score,
    );
  });

  it("a larger effort lowers the score", () => {
    const small = scoreAction(base).score;
    const medium = scoreAction({ ...base, effort: "medium" }).score;
    const large = scoreAction({ ...base, effort: "large" }).score;
    expect(small).toBeGreaterThan(medium);
    expect(medium).toBeGreaterThan(large);
  });

  it("maps opportunity value to levels", () => {
    expect(
      scoreAction({ ...base, demand: 1, gap: 1, business: 1 }).opportunity,
    ).toBe("high");
    expect(scoreAction(base).opportunity).toBe("medium");
    expect(
      scoreAction({ ...base, demand: 0, gap: 0, business: 0 }).opportunity,
    ).toBe("low");
  });
});

describe("opportunityRose", () => {
  it.each([
    ["low", "medium", true],
    ["medium", "high", true],
    ["low", "high", true],
    ["medium", "medium", false],
    ["high", "medium", false],
  ] as const)("%s to %s is %s", (from, to, expected) => {
    expect(opportunityRose(from, to)).toBe(expected);
  });
});
