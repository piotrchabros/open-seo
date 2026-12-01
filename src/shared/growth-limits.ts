import {
  AUTUMN_AGENCY_ANNUAL_PLAN_ID,
  AUTUMN_AGENCY_PLAN_ID,
  AUTUMN_PRO_ANNUAL_PLAN_ID,
  AUTUMN_PRO_PLAN_ID,
} from "./billing";

/** Monthly allowances, admitted through usage_allowance_claims. */
export const GROWTH_ALLOWANCES = [
  "readiness_url",
  "brand_analysis",
  "article",
  "schema_site_page",
] as const;
export type GrowthAllowance = (typeof GROWTH_ALLOWANCES)[number];

// Stock limits: totals checked on write, never claimed per month.
type GrowthLimit = GrowthAllowance | "knowledge_chars" | "wizard_chars";
type Tier = "base" | "pro" | "agency";

const TIER_BY_PLAN: Record<string, Tier> = {
  [AUTUMN_PRO_PLAN_ID]: "pro",
  [AUTUMN_PRO_ANNUAL_PLAN_ID]: "pro",
  [AUTUMN_AGENCY_PLAN_ID]: "agency",
  [AUTUMN_AGENCY_ANNUAL_PLAN_ID]: "agency",
};

const LIMITS: Record<GrowthLimit, Record<Tier, number>> = {
  readiness_url: { base: 5, pro: 25, agency: 100 },
  brand_analysis: { base: 2, pro: 10, agency: 30 },
  article: { base: 5, pro: 25, agency: 100 },
  schema_site_page: { base: 25, pro: 100, agency: 500 },
  knowledge_chars: { base: 600_000, pro: 2_000_000, agency: 5_000_000 },
  wizard_chars: { base: 60_000, pro: 120_000, agency: 200_000 },
};

/**
 * The plan's limit; Infinity off hosted (no billing). Free and base plans get "base".
 * `hosted` is passed in because isHostedServerAuthMode() is async and server-only;
 * client callers pass isHostedClientAuthMode().
 */
export function limitFor(
  limit: GrowthLimit,
  planId: string | null,
  hosted: boolean,
): number {
  if (!hosted) return Infinity;
  return LIMITS[limit][(planId && TIER_BY_PLAN[planId]) || "base"];
}
