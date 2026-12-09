import {
  AUTUMN_SEO_DATA_CREDITS_PER_USD,
  creditsForProviderUsd,
} from "@/shared/billing";
import type { MonitorType } from "@/types/schemas/monitoring";

// Monthly cost estimates for the paid monitors. Provider unit prices live on
// the server, so callers pass them in; this module only does the arithmetic.

/** Weekly runs per month, the planning figure used across the app. */
const WEEKLY_RUNS_PER_MONTH = 4.35;

export const runsPerMonth = (frequency: "daily" | "weekly") =>
  frequency === "daily" ? 30 : WEEKLY_RUNS_PER_MONTH;

/** One run's share of a monthly estimate, rounded up. */
export function creditsPerRun(
  monthlyCredits: number,
  frequency: "daily" | "weekly",
) {
  if (monthlyCredits <= 0) return 0;
  return Math.ceil(monthlyCredits / runsPerMonth(frequency));
}

export type MonitorCost = {
  type: MonitorType;
  /** Customer USD: credits at list price when hosted, provider USD otherwise. */
  monthlyUsd: number;
  monthlyCredits: number;
  note: string | null;
};

/**
 * A monitor's monthly cost from its provider USD. `credits` overrides the
 * conversion when the caller already priced each call in credits. Self-hosted
 * installs spend no credits and see provider USD.
 */
export function monitorCost(input: {
  type: MonitorType;
  providerUsd: number;
  credits?: number;
  hosted: boolean;
  note?: string | null;
}): MonitorCost {
  const usd = Math.max(0, input.providerUsd);
  const credits =
    usd > 0 ? Math.max(0, input.credits ?? creditsForProviderUsd(usd)) : 0;
  return {
    type: input.type,
    monthlyUsd: input.hosted
      ? credits / AUTUMN_SEO_DATA_CREDITS_PER_USD
      : Math.round(usd * 1e4) / 1e4,
    monthlyCredits: input.hosted ? credits : 0,
    note: input.note ?? null,
  };
}

/** One weekly backlink run: a fixed number of task calls plus returned rows. */
export function backlinksMonthlyUsd(input: {
  calls: number;
  rows: number;
  taskUsd: number;
  rowUsd: number;
}) {
  return (
    (input.taskUsd * input.calls + input.rowUsd * input.rows) *
    WEEKLY_RUNS_PER_MONTH
  );
}

/** One Lighthouse check per priority page each week. */
export function performanceMonthlyUsd(pages: number, lighthouseUsd: number) {
  return lighthouseUsd * pages * WEEKLY_RUNS_PER_MONTH;
}

export function totalMonthlyCredits(costs: readonly MonitorCost[]) {
  return costs.reduce((sum, c) => sum + c.monthlyCredits, 0);
}
