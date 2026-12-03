import type { RuleColor, ScoreColor } from "./types";

/** Group score: `na` rules are ignored; 3+ red is red, no red and at most 2 orange is green. */
export function scoreGroup(rules: readonly { color: RuleColor }[]): ScoreColor {
  const reds = rules.filter((r) => r.color === "red").length;
  const oranges = rules.filter((r) => r.color === "orange").length;
  if (reds >= 3) return "red";
  if (reds === 0 && oranges <= 2) return "green";
  return "orange";
}
