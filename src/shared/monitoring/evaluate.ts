/* eslint-disable max-lines -- one pure evaluator per rule kind, sharing the context and finding helpers */
import type {
  Comparison,
  DataQuality,
  DomainMark,
  EvidenceKind,
  MetricSource,
  RuleKind,
  ScopeType,
  Severity,
} from "@/types/schemas/monitoring";
import {
  NOT_FOUND_POSITION,
  PERF_METRIC_LABELS,
  QUALITY_DOMAIN_RANK,
  RULE_DEFINITIONS,
  incidentKeyFor,
} from "./rules";

// Pure rule evaluation. The service loads the current run's measurements, the
// prior complete values, open incident baselines, assets and backlink changes,
// and turns findings into incidents.
//
// An evaluator returns no finding for a scope (neither firing nor clear) when
// its data is not complete, the minimum sample is not met, there is nothing to
// compare with yet, or a not-found ranking is not yet confirmed. A scope with
// no finding leaves its incident unchanged. `fires: false` means the data is
// complete and the condition is not met, which may resolve an open incident.
//
// While an incident is open its baseline stays the value it was detected
// against, so a sustained drop keeps firing until the metric recovers instead
// of resolving because the next comparison is against the already-low value.

export type SnapshotInput = {
  metric: string;
  scopeType: ScopeType;
  scopeKey: string;
  assetId: string | null;
  value: number | null;
  textValue: string | null;
  /** Previous period (windowed metrics) or the preceding complete value. */
  previousValue: number | null;
  sampleSize: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  dataQuality: DataQuality;
  source: MetricSource;
  collectedAt: string;
};

export type RuleInput = {
  id: string;
  kind: RuleKind;
  severity: Severity;
  metric: string;
  thresholdValue: number;
  minimumSample: number | null;
  windowDays: number | null;
};

export type AssetInfo = {
  id: string;
  url: string | null;
  urlKey: string | null;
  isHome: boolean;
  isMoneyPage: boolean;
};

export type DomainInfo = {
  id: string;
  domain: string;
  mark: DomainMark | null;
  rank: number | null;
  lost: boolean;
};

export type ChangeInfo = {
  id: string;
  kind: string;
  domainId: string | null;
  domain: string | null;
  targetUrlKey: string | null;
  targetUrl: string | null;
  sourceUrl: string | null;
  dofollow: boolean | null;
  detectedAt: string;
};

export type EvaluateContext = {
  snapshots: SnapshotInput[];
  /** `${metric}|${scopeKey}` → prior complete values, most recent first. */
  history: Map<string, (number | null)[]>;
  /** incident key → baseline value of the open incident. */
  openBaselines: Map<string, number | null>;
  assets: Map<string, AssetInfo>;
  /** Rank keyword id → keyword text, for titles. */
  keywordLabels: Map<string, string>;
  /** Backlink domain state, only for backlink evaluations. */
  domains: DomainInfo[];
  /** Backlink changes of the last 30 days, this run included. */
  changes: ChangeInfo[];
  now: string;
};

export type EvidenceInput = {
  kind: EvidenceKind;
  label: string;
  valueText: string;
  href: string | null;
  backlinkChangeId: string | null;
};

export type Finding = {
  ruleId: string;
  kind: RuleKind;
  severity: Severity;
  incidentKey: string;
  scopeType: ScopeType;
  scopeKey: string;
  assetId: string | null;
  metric: string;
  fires: boolean;
  currentValue: number | null;
  baselineValue: number | null;
  delta: number | null;
  comparison: Comparison;
  comparisonStart: string | null;
  comparisonEnd: string | null;
  source: MetricSource;
  title: string;
  description: string;
  evidence: EvidenceInput[];
};

export const historyKey = (metric: string, scopeKey: string) =>
  `${metric}|${scopeKey}`;

const DAY_MS = 86_400_000;

function round(n: number, digits = 1) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function pctDrop(base: number, current: number) {
  return ((base - current) / base) * 100;
}

function previousPeriod(s: SnapshotInput) {
  if (!s.periodStart || !s.periodEnd) return { start: null, end: null };
  const start = Date.parse(s.periodStart);
  const end = Date.parse(s.periodEnd);
  const len = end - start + DAY_MS;
  return {
    start: new Date(start - len).toISOString().slice(0, 10),
    end: new Date(start - DAY_MS).toISOString().slice(0, 10),
  };
}

type Built = Omit<
  Finding,
  "ruleId" | "kind" | "severity" | "incidentKey" | "source" | "metric"
> & { source?: MetricSource; metric?: string };

function finding(rule: RuleInput, b: Built): Finding {
  const def = RULE_DEFINITIONS[rule.kind];
  const metric = b.metric ?? rule.metric;
  return {
    ...b,
    ruleId: rule.id,
    kind: rule.kind,
    severity: rule.severity,
    metric,
    source: b.source ?? def.source,
    incidentKey: incidentKeyFor(rule.kind, b.scopeType, b.scopeKey, metric),
  };
}

function currentFor(ctx: EvaluateContext, metric: string) {
  return ctx.snapshots.filter((s) => s.metric === metric);
}

function pageUrl(ctx: EvaluateContext, s: SnapshotInput) {
  return (s.assetId && ctx.assets.get(s.assetId)?.url) ?? s.scopeKey;
}

function evidence(
  kind: EvidenceKind,
  label: string,
  valueText: string,
  href: string | null = null,
  backlinkChangeId: string | null = null,
): EvidenceInput {
  return { kind, label, valueText, href, backlinkChangeId };
}

function snapshotBase(
  rule: RuleInput,
  ctx: EvaluateContext,
  s: SnapshotInput,
): number | null {
  const key = incidentKeyFor(rule.kind, s.scopeType, s.scopeKey, s.metric);
  if (ctx.openBaselines.has(key)) return ctx.openBaselines.get(key) ?? null;
  return s.previousValue;
}

// ---------------------------------------------------------------------------
// Evaluators

/** A page state that is present (value 1) or absent (0). */
function evalPageState(
  rule: RuleInput,
  ctx: EvaluateContext,
  evidenceKind: EvidenceKind,
  label: string,
): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  return currentFor(ctx, def.metric)
    .filter((s) => s.dataQuality === "complete" && s.value !== null)
    .map((s) => {
      const url = pageUrl(ctx, s);
      const fires = (s.value ?? 0) >= rule.thresholdValue;
      return finding(rule, {
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: s.value,
        baselineValue: s.previousValue,
        delta: null,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({ url, host: s.textValue ?? "" }),
        description: fires
          ? `${label}: ${s.textValue ?? "present"}. Checked ${s.collectedAt.slice(0, 10)}.`
          : `${label}: not present.`,
        evidence: [
          evidence(evidenceKind, label, s.textValue ?? "present", url),
        ],
      });
    });
}

function evalServerErrorKeyPage(
  rule: RuleInput,
  ctx: EvaluateContext,
): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  return currentFor(ctx, def.metric)
    .filter((s) => {
      const asset = s.assetId ? ctx.assets.get(s.assetId) : undefined;
      return (
        s.dataQuality === "complete" &&
        s.value !== null &&
        (asset?.isHome || asset?.isMoneyPage)
      );
    })
    .map((s) => {
      const url = pageUrl(ctx, s);
      const status = s.value ?? 0;
      const fires = status >= rule.thresholdValue && status < 600;
      return finding(rule, {
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: status,
        baselineValue: null,
        delta: null,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({ url, status }),
        description: `The page answered HTTP ${status} on ${s.collectedAt.slice(0, 10)}, also on retry.`,
        evidence: [
          evidence("http_response", "HTTP status", String(status), url),
        ],
      });
    });
}

/** Percentage drop against the open baseline or the previous value. */
function evalPctDrop(rule: RuleInput, ctx: EvaluateContext): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  const out: Finding[] = [];
  for (const s of currentFor(ctx, def.metric)) {
    if (s.dataQuality !== "complete") continue;
    const url = s.scopeType === "page" ? pageUrl(ctx, s) : "";
    const period =
      def.comparison === "previous_period"
        ? previousPeriod(s)
        : { start: null, end: null };

    if (rule.kind === "sitemap_drop_pct" && s.textValue === "unreachable") {
      out.push(
        finding(rule, {
          scopeType: s.scopeType,
          scopeKey: s.scopeKey,
          assetId: s.assetId,
          fires: true,
          currentValue: null,
          baselineValue: snapshotBase(rule, ctx, s),
          delta: null,
          comparison: def.comparison,
          comparisonStart: null,
          comparisonEnd: null,
          title: def.title({ unreachable: 1 }),
          description: "The sitemap could not be fetched.",
          evidence: [evidence("url", "Sitemap", "unreachable")],
        }),
      );
      continue;
    }
    if (s.value === null) continue;
    const base = snapshotBase(rule, ctx, s);
    if (base === null || base <= 0) continue;
    if (rule.minimumSample !== null && base < rule.minimumSample) continue;
    const pct = pctDrop(base, s.value);
    const fires = pct >= rule.thresholdValue;
    out.push(
      finding(rule, {
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: s.value,
        baselineValue: base,
        delta: s.value - base,
        comparison: def.comparison,
        comparisonStart: period.start,
        comparisonEnd: period.end,
        title: def.title({ pct: round(Math.max(pct, 0)), url }),
        description: `${s.metric}: ${s.value} against ${base}${
          period.start ? ` (${period.start} to ${period.end})` : ""
        }.`,
        evidence: [
          evidence("metric", s.metric, `${s.value} (was ${base})`, url || null),
        ],
      }),
    );
  }
  return out;
}

/** A value above (or below) an absolute threshold. */
function evalAbsolute(
  rule: RuleInput,
  ctx: EvaluateContext,
  direction: "above" | "atLeast" | "below",
): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  const metric = rule.kind === "perf_threshold" ? rule.metric : def.metric;
  return currentFor(ctx, metric)
    .filter((s) => s.dataQuality === "complete" && s.value !== null)
    .map((s) => {
      const value = s.value ?? 0;
      const fires =
        direction === "above"
          ? value > rule.thresholdValue
          : direction === "atLeast"
            ? value >= rule.thresholdValue
            : value < rule.thresholdValue;
      const url = s.scopeType === "page" ? pageUrl(ctx, s) : "";
      const shown =
        metric === "cls"
          ? String(round(value, 2))
          : metric.endsWith("_ms")
            ? `${round(value / 1000, 2)} s`
            : String(round(value));
      return finding(rule, {
        metric,
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: value,
        baselineValue: rule.thresholdValue,
        delta: value - rule.thresholdValue,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({
          pct: round(value),
          count: value,
          days: Math.floor(value),
          value: shown,
          label: PERF_METRIC_LABELS[metric] ?? metric,
          url,
        }),
        description: `${PERF_METRIC_LABELS[metric] ?? metric}: ${shown}, threshold ${rule.thresholdValue}.`,
        evidence: [
          evidence(
            "metric",
            PERF_METRIC_LABELS[metric] ?? metric,
            shown,
            url || null,
          ),
        ],
      });
    });
}

function evalRank(rule: RuleInput, ctx: EvaluateContext): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  const out: Finding[] = [];
  for (const s of currentFor(ctx, "position")) {
    if (s.dataQuality !== "complete") continue;
    const prior = ctx.history.get(historyKey("position", s.scopeKey)) ?? [];
    let current = s.value;
    if (current === null) {
      // Not found counts only when the preceding successful reading agrees.
      if (prior.length === 0 || prior[0] !== null) continue;
      current = NOT_FOUND_POSITION;
    }
    const key = incidentKeyFor(rule.kind, s.scopeType, s.scopeKey, "position");
    const base = ctx.openBaselines.has(key)
      ? (ctx.openBaselines.get(key) ?? null)
      : (prior.find((p): p is number => p !== null) ?? null);
    if (base === null) continue;

    let fires: boolean;
    let title: string;
    const keyword = ctx.keywordLabels.get(s.scopeKey) ?? s.scopeKey;
    const shownCurrent =
      current >= NOT_FOUND_POSITION ? "not found" : String(current);
    if (rule.kind === "rank_band_exit") {
      const fromBand = rule.severity === "critical" ? 3 : 10;
      fires = base <= fromBand && current > rule.thresholdValue;
      title = def.title({
        keyword,
        from_band: fromBand,
        to_band: rule.thresholdValue,
      });
    } else {
      fires = base <= 10 && current - base >= rule.thresholdValue;
      title = def.title({
        keyword,
        drop: current - base,
        from: base,
        to: shownCurrent,
      });
    }
    out.push(
      finding(rule, {
        metric: "position",
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: current,
        baselineValue: base,
        delta: current - base,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title,
        description: `Position ${shownCurrent}, was ${base}. Checked ${s.collectedAt.slice(0, 10)}.`,
        evidence: [
          evidence(
            "ranking",
            keyword,
            `${base} → ${shownCurrent}`,
            s.textValue,
          ),
        ],
      }),
    );
  }
  return out;
}

function evalAiVisibility(rule: RuleInput, ctx: EvaluateContext): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  const out: Finding[] = [];
  for (const s of currentFor(ctx, def.metric)) {
    if (s.dataQuality !== "complete" || s.value === null) continue;
    const key = incidentKeyFor(rule.kind, s.scopeType, s.scopeKey, s.metric);
    const prior = ctx.history.get(historyKey(s.metric, s.scopeKey)) ?? [];
    let base: number | null;
    let fires: boolean;
    if (ctx.openBaselines.has(key)) {
      base = ctx.openBaselines.get(key) ?? null;
      if (base === null) continue;
      fires = base - s.value >= rule.thresholdValue;
    } else {
      // Both of the last two runs must sit the threshold below the run before them.
      const [h0, h1] = prior;
      if (h0 === undefined || h1 === undefined || h0 === null || h1 === null)
        continue;
      base = h1;
      fires =
        h1 - s.value >= rule.thresholdValue && h1 - h0 >= rule.thresholdValue;
    }
    out.push(
      finding(rule, {
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: s.assetId,
        fires,
        currentValue: s.value,
        baselineValue: base,
        delta: s.value - base,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({ points: round(Math.max(base - s.value, 0)) }),
        description: `Brand visibility ${round(s.value)}%, was ${round(base)}% before the last two runs.`,
        evidence: [
          evidence(
            "metric",
            "Brand visibility",
            `${round(s.value)}% (was ${round(base)}%)`,
          ),
        ],
      }),
    );
  }
  return out;
}

function evalSystemState(rule: RuleInput, ctx: EvaluateContext): Finding[] {
  const def = RULE_DEFINITIONS[rule.kind];
  return currentFor(ctx, def.metric)
    .filter((s) => s.value !== null)
    .map((s) => {
      const fires =
        rule.kind === "source_disconnected" ? s.value === 0 : s.value === 1;
      const label =
        rule.kind === "source_disconnected"
          ? s.scopeKey === "ga4"
            ? "Google Analytics"
            : "Search Console"
          : (s.textValue ?? "credit limit");
      return finding(rule, {
        scopeType: s.scopeType,
        scopeKey: s.scopeKey,
        assetId: null,
        fires,
        currentValue: s.value,
        baselineValue: null,
        delta: null,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({ source: label, reason: label }),
        description:
          rule.kind === "source_disconnected"
            ? `${label} could not be read: access was revoked or expired.`
            : `A paid ${s.scopeKey} run was skipped: ${label}.`,
        evidence: [evidence("metric", "Status", label)],
      });
    });
}

/** Backlink rules need a complete referring-domain list in this run. */
function backlinkDataComplete(ctx: EvaluateContext, linkLevel = false) {
  const metric = linkLevel ? "backlinks_live_in_sample" : "referring_domains";
  return ctx.snapshots.some(
    (s) => s.metric === metric && s.dataQuality === "complete",
  );
}

function changesInWindow(ctx: EvaluateContext, days: number, kind: string) {
  const since = Date.parse(ctx.now) - days * DAY_MS;
  return ctx.changes.filter(
    (c) => c.kind === kind && Date.parse(c.detectedAt) >= since,
  );
}

function evalDomainLostMarked(
  rule: RuleInput,
  ctx: EvaluateContext,
): Finding[] {
  if (!backlinkDataComplete(ctx)) return [];
  const def = RULE_DEFINITIONS[rule.kind];
  return ctx.domains
    .filter((d) =>
      rule.severity === "critical"
        ? d.mark === "watched"
        : d.mark === "important" ||
          (d.mark === null && (d.rank ?? 0) >= QUALITY_DOMAIN_RANK),
    )
    .flatMap((d) => {
      const lostChange = ctx.changes.find(
        (c) => c.kind === "lost_domain" && c.domainId === d.id,
      );
      // A domain lost before the window says nothing new: no alert, and the
      // incident it opened stays until the domain links again.
      if (d.lost && !lostChange) return [];
      const reason =
        d.mark === "watched"
          ? "marked watched"
          : d.mark === "important"
            ? "marked important"
            : "quality domain";
      return finding(rule, {
        scopeType: "domain",
        scopeKey: d.id,
        assetId: null,
        fires: d.lost,
        currentValue: d.lost ? 0 : 1,
        baselineValue: 1,
        delta: d.lost ? -1 : 0,
        comparison: def.comparison,
        comparisonStart: null,
        comparisonEnd: null,
        title: def.title({ domain: d.domain, reason }),
        description: d.lost
          ? `No live link from ${d.domain} remains (${reason}).`
          : `${d.domain} links again.`,
        evidence: [
          evidence(
            "backlink_change",
            "Lost domain",
            d.domain,
            null,
            lostChange?.id ?? null,
          ),
        ],
      });
    });
}

function evalDomainsLostCount(
  rule: RuleInput,
  ctx: EvaluateContext,
): Finding[] {
  if (!backlinkDataComplete(ctx)) return [];
  const def = RULE_DEFINITIONS[rule.kind];
  const days = rule.windowDays ?? 7;
  const marks = new Map(ctx.domains.map((d) => [d.id, d.mark]));
  const lost = changesInWindow(ctx, days, "lost_domain").filter((c) => {
    const mark = c.domainId ? marks.get(c.domainId) : null;
    if (mark === "excluded") return false;
    return rule.kind === "backlink_important_lost_count"
      ? mark === "important"
      : true;
  });
  const count = lost.length;
  return [
    finding(rule, {
      scopeType: "project",
      scopeKey: "project",
      assetId: null,
      fires: count >= rule.thresholdValue,
      currentValue: count,
      baselineValue: rule.thresholdValue,
      delta: count - rule.thresholdValue,
      comparison: def.comparison,
      comparisonStart: new Date(Date.parse(ctx.now) - days * DAY_MS)
        .toISOString()
        .slice(0, 10),
      comparisonEnd: ctx.now.slice(0, 10),
      title: def.title({ count, days }),
      description: `${count} referring domains lost in the last ${days} days.`,
      evidence: lost
        .slice(0, 50)
        .map((c) =>
          evidence(
            "backlink_change",
            "Lost domain",
            c.domain ?? "",
            null,
            c.id,
          ),
        ),
    }),
  ];
}

function evalDomainsLostShare(
  rule: RuleInput,
  ctx: EvaluateContext,
): Finding[] {
  if (!backlinkDataComplete(ctx)) return [];
  const def = RULE_DEFINITIONS[rule.kind];
  const days = rule.windowDays ?? 30;
  const marks = new Map(ctx.domains.map((d) => [d.id, d.mark]));
  const lost = changesInWindow(ctx, days, "lost_domain").filter(
    (c) => !c.domainId || marks.get(c.domainId) !== "excluded",
  );
  const live =
    ctx.snapshots.find((s) => s.metric === "referring_domains")?.value ?? 0;
  const atStart = live + lost.length;
  if (atStart === 0) return [];
  const pct = (lost.length / atStart) * 100;
  return [
    finding(rule, {
      scopeType: "project",
      scopeKey: "project",
      assetId: null,
      fires: pct > rule.thresholdValue,
      currentValue: round(pct),
      baselineValue: rule.thresholdValue,
      delta: round(pct - rule.thresholdValue),
      comparison: def.comparison,
      comparisonStart: new Date(Date.parse(ctx.now) - days * DAY_MS)
        .toISOString()
        .slice(0, 10),
      comparisonEnd: ctx.now.slice(0, 10),
      title: def.title({ pct: round(pct), days }),
      description: `${lost.length} of ${atStart} referring domains lost in the last ${days} days.`,
      evidence: lost
        .slice(0, 50)
        .map((c) =>
          evidence(
            "backlink_change",
            "Lost domain",
            c.domain ?? "",
            null,
            c.id,
          ),
        ),
    }),
  ];
}

function evalPageDofollowLost(
  rule: RuleInput,
  ctx: EvaluateContext,
): Finding[] {
  if (!backlinkDataComplete(ctx, true)) return [];
  const def = RULE_DEFINITIONS[rule.kind];
  const days = rule.windowDays ?? 7;
  const lost = changesInWindow(ctx, days, "lost_link").filter(
    (c) => c.dofollow,
  );
  const out: Finding[] = [];
  for (const asset of ctx.assets.values()) {
    if (!asset.urlKey) continue;
    const forPage = lost.filter((c) => c.targetUrlKey === asset.urlKey);
    const count = forPage.length;
    out.push(
      finding(rule, {
        scopeType: "page",
        scopeKey: asset.id,
        assetId: asset.id,
        fires: count >= rule.thresholdValue,
        currentValue: count,
        baselineValue: rule.thresholdValue,
        delta: count - rule.thresholdValue,
        comparison: def.comparison,
        comparisonStart: new Date(Date.parse(ctx.now) - days * DAY_MS)
          .toISOString()
          .slice(0, 10),
        comparisonEnd: ctx.now.slice(0, 10),
        title: def.title({ url: asset.url ?? "", count, days }),
        description: `${count} dofollow links to this page lost in the last ${days} days.`,
        evidence: forPage
          .slice(0, 50)
          .map((c) =>
            evidence(
              "backlink_change",
              "Lost link",
              c.sourceUrl ?? c.domain ?? "",
              c.sourceUrl,
              c.id,
            ),
          ),
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------

/** Findings of one rule over the evaluation context. */
export function evaluate(rule: RuleInput, ctx: EvaluateContext): Finding[] {
  switch (rule.kind) {
    case "page_noindex":
      return evalPageState(rule, ctx, "directive", "Robots directive");
    case "canonical_changed":
      return evalPageState(rule, ctx, "canonical", "Canonical");
    case "robots_blocks_key_page":
      return evalPageState(rule, ctx, "robots_rule", "robots.txt rule");
    case "home_redirect_host":
      return evalPageState(rule, ctx, "http_response", "Final host");
    case "server_error_key_page":
      return evalServerErrorKeyPage(rule, ctx);
    case "indexable_drop_pct":
    case "sitemap_drop_pct":
    case "gsc_clicks_drop_pct":
    case "ga_conversions_drop_pct":
    case "backlink_page_links_drop_pct":
      return evalPctDrop(rule, ctx);
    case "server_error_share":
    case "perf_threshold":
      return evalAbsolute(rule, ctx, "above");
    case "backlink_spam_spike":
      return evalAbsolute(rule, ctx, "atLeast");
    case "ssl_expiry_days":
      return evalAbsolute(rule, ctx, "below");
    case "rank_drop_positions":
    case "rank_band_exit":
      return evalRank(rule, ctx);
    case "ai_visibility_drop_points":
      return evalAiVisibility(rule, ctx);
    case "source_disconnected":
    case "credit_limit_reached":
      return evalSystemState(rule, ctx);
    case "backlink_domain_lost_marked":
      return evalDomainLostMarked(rule, ctx);
    case "backlink_domains_lost_count":
    case "backlink_important_lost_count":
      return evalDomainsLostCount(rule, ctx);
    case "backlink_domains_lost_share":
      return evalDomainsLostShare(rule, ctx);
    case "backlink_page_dofollow_lost":
      return evalPageDofollowLost(rule, ctx);
  }
}

const findingRank = (f: Finding) =>
  (f.fires ? 2 : 0) + (f.severity === "critical" ? 1 : 0);

/**
 * Keeps one finding per incident key: a firing critical beats a firing
 * warning, and a firing finding beats a clear one.
 */
export function pickFindings(findings: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();
  for (const f of findings) {
    const prev = byKey.get(f.incidentKey);
    if (!prev || findingRank(f) > findingRank(prev))
      byKey.set(f.incidentKey, f);
  }
  return [...byKey.values()];
}
