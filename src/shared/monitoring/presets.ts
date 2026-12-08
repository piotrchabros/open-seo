import {
  RULE_KINDS,
  type Area,
  type Preset,
  type RuleKind,
  type Severity,
} from "@/types/schemas/monitoring";
import { RULE_DEFINITIONS } from "./rules";

// Five editable presets. They differ only in thresholds and minimum samples.
// State rules ("on") use threshold 1: the state is present.

type PresetRule = {
  kind: RuleKind;
  severity: Severity;
  metric: string;
  thresholdValue: number;
  minimumSample: number | null;
  windowDays: number | null;
  cooldownHours: number;
};

const COOLDOWN_HOURS: Record<Area, number> = {
  technical: 24,
  rankings: 72,
  traffic: 168,
  backlinks: 168,
  performance: 168,
  ai_visibility: 168,
};

type Spec = {
  critical?: number;
  warning?: number;
  minimumSample?: number;
  windowDays?: number;
};

type PresetValues = Partial<Record<RuleKind, Spec>>;

const ON = 1;

function base(overrides: {
  sitemapDrop: number;
  gscMin: number;
  gaMin: number;
  spam: number;
  domainsLost: number;
}): PresetValues {
  return {
    page_noindex: { critical: ON },
    canonical_changed: { warning: ON },
    robots_blocks_key_page: { critical: ON },
    indexable_drop_pct: { critical: 5, warning: 3 },
    server_error_key_page: { critical: 500 },
    server_error_share: { warning: 1 },
    home_redirect_host: { critical: ON },
    sitemap_drop_pct: { warning: overrides.sitemapDrop },
    rank_drop_positions: { critical: 5, warning: 3 },
    rank_band_exit: { critical: 10, warning: 20 },
    gsc_clicks_drop_pct: {
      critical: 30,
      warning: 15,
      minimumSample: overrides.gscMin,
      windowDays: 7,
    },
    ga_conversions_drop_pct: {
      critical: 25,
      warning: 15,
      minimumSample: overrides.gaMin,
      windowDays: 7,
    },
    backlink_domain_lost_marked: { critical: ON, warning: ON },
    backlink_domains_lost_count: {
      critical: overrides.domainsLost,
      windowDays: 7,
    },
    backlink_important_lost_count: { critical: 3, windowDays: 7 },
    backlink_domains_lost_share: { critical: 10, warning: 5, windowDays: 30 },
    backlink_page_dofollow_lost: { critical: 3, windowDays: 7 },
    backlink_page_links_drop_pct: { warning: 20 },
    backlink_spam_spike: { warning: overrides.spam },
    ai_visibility_drop_points: { critical: 10, warning: 5 },
    ssl_expiry_days: { critical: 14, warning: 30 },
  };
}

const PRESET_VALUES: Record<Preset, PresetValues> = {
  small_business: base({
    sitemapDrop: 20,
    gscMin: 50,
    gaMin: 20,
    spam: 20,
    domainsLost: 4,
  }),
  ecommerce: base({
    sitemapDrop: 10,
    gscMin: 100,
    gaMin: 50,
    spam: 50,
    domainsLost: 4,
  }),
  b2b: base({
    sitemapDrop: 20,
    gscMin: 50,
    gaMin: 20,
    spam: 20,
    domainsLost: 4,
  }),
  local_business: base({
    sitemapDrop: 20,
    gscMin: 30,
    gaMin: 10,
    spam: 20,
    domainsLost: 3,
  }),
  agency: base({
    sitemapDrop: 10,
    gscMin: 100,
    gaMin: 50,
    spam: 50,
    domainsLost: 4,
  }),
};

/** perf_threshold thresholds in metric units: LCP and INP in ms, CLS unitless. */
const PERF_THRESHOLDS: Record<
  Severity,
  { lcp_ms: number; inp_ms: number; cls: number }
> = {
  critical: { lcp_ms: 4000, inp_ms: 500, cls: 0.25 },
  warning: { lcp_ms: 2500, inp_ms: 200, cls: 0.1 },
};

/** One row per kind and severity (perf: per metric too), from a preset. */
export function buildPresetRules(preset: Preset): PresetRule[] {
  const rules: PresetRule[] = [];
  const values = PRESET_VALUES[preset];
  for (const kind of RULE_KINDS) {
    const spec = values[kind];
    if (!spec) continue;
    const def = RULE_DEFINITIONS[kind];
    for (const severity of ["critical", "warning"] as const) {
      const thresholdValue = spec[severity];
      if (thresholdValue === undefined) continue;
      rules.push({
        kind,
        severity,
        metric: def.metric,
        thresholdValue,
        minimumSample: spec.minimumSample ?? null,
        windowDays: spec.windowDays ?? null,
        cooldownHours: COOLDOWN_HOURS[def.area],
      });
    }
  }
  for (const severity of ["critical", "warning"] as const) {
    for (const [metric, thresholdValue] of Object.entries(
      PERF_THRESHOLDS[severity],
    )) {
      rules.push({
        kind: "perf_threshold",
        severity,
        metric,
        thresholdValue,
        minimumSample: null,
        windowDays: null,
        cooldownHours: COOLDOWN_HOURS.performance,
      });
    }
  }
  return rules;
}

/** System rules: always on, not editable, created with every profile. */
export function buildSystemRules(): PresetRule[] {
  return (["source_disconnected", "credit_limit_reached"] as const).map(
    (kind) => ({
      kind,
      severity: "warning",
      metric: RULE_DEFINITIONS[kind].metric,
      thresholdValue: ON,
      minimumSample: null,
      windowDays: null,
      cooldownHours: 24,
    }),
  );
}
