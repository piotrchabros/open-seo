import type { GROWTH_ACTION_TYPES } from "@/types/schemas/growthActions";
import type {
  Area,
  Comparison,
  MetricSource,
  Operator,
  RuleKind,
  ScopeType,
} from "@/types/schemas/monitoring";

// Fixed rule kinds. Each has a pure evaluator in evaluate.ts; thresholds live
// in threshold_rules rows. Titles and fixes are fixed templates: page text,
// anchors and URLs are only ever values filled into them.

type TitleParams = Record<string, string | number>;

type RuleDefinition = {
  area: Area;
  /** Default metric; perf_threshold rules set their own per row. */
  metric: string;
  scopeType: ScopeType;
  comparison: Comparison;
  operator: Operator;
  source: MetricSource;
  /** Always on, not editable, not part of presets. */
  system: boolean;
  /** Higher values are worse (thresholds are "above"); used by the UI only. */
  title: (p: TitleParams) => string;
  fix: string;
};

const v = (p: TitleParams, key: string) => String(p[key] ?? "");

export const RULE_DEFINITIONS: Record<RuleKind, RuleDefinition> = {
  page_noindex: {
    area: "technical",
    metric: "noindex",
    scopeType: "page",
    comparison: "absolute",
    operator: "state_is",
    source: "direct_fetch",
    system: false,
    title: (p) => `Priority page set to noindex: ${v(p, "url")}`,
    fix: "Remove noindex (or none) from the page's robots meta tag and the X-Robots-Tag header, then request indexing in Search Console.",
  },
  canonical_changed: {
    area: "technical",
    metric: "canonical_elsewhere",
    scopeType: "page",
    comparison: "absolute",
    operator: "state_is",
    source: "direct_fetch",
    system: false,
    title: (p) => `Priority page canonical points elsewhere: ${v(p, "url")}`,
    fix: "Point the page's canonical link to its own URL, unless the move to the other URL is intended.",
  },
  robots_blocks_key_page: {
    area: "technical",
    metric: "robots_blocked",
    scopeType: "page",
    comparison: "absolute",
    operator: "state_is",
    source: "direct_fetch",
    system: false,
    title: (p) => `robots.txt blocks a priority page: ${v(p, "url")}`,
    fix: "Remove or narrow the robots.txt Disallow rule that matches this page.",
  },
  indexable_drop_pct: {
    area: "technical",
    metric: "indexable_pages",
    scopeType: "project",
    comparison: "previous_snapshot",
    operator: "decrease_pct",
    source: "direct_fetch",
    system: false,
    title: (p) => `Indexable pages down ${v(p, "pct")}%`,
    fix: "Check the pages that turned non-indexable for new noindex tags, redirects, errors or canonicals pointing elsewhere.",
  },
  server_error_key_page: {
    area: "technical",
    metric: "http_status",
    scopeType: "page",
    comparison: "absolute",
    operator: "above",
    source: "direct_fetch",
    system: false,
    title: (p) => `Server error ${v(p, "status")} on ${v(p, "url")}`,
    fix: "Check the server and application logs for this URL and fix the error; it blocks visitors and crawlers.",
  },
  server_error_share: {
    area: "technical",
    metric: "server_error_share",
    scopeType: "project",
    comparison: "absolute",
    operator: "above",
    source: "direct_fetch",
    system: false,
    title: (p) => `${v(p, "pct")}% of checked pages return server errors`,
    fix: "Look for a common cause (deploy, plugin, hosting limits) across the pages returning 5xx.",
  },
  home_redirect_host: {
    area: "technical",
    metric: "home_redirect_host",
    scopeType: "page",
    comparison: "absolute",
    operator: "state_is",
    source: "direct_fetch",
    system: false,
    title: (p) => `Home page now redirects to ${v(p, "host")}`,
    fix: "Confirm the domain move is intended; if not, remove the redirect. If it is, update the project's domain.",
  },
  sitemap_drop_pct: {
    area: "technical",
    metric: "sitemap_urls",
    scopeType: "project",
    comparison: "previous_snapshot",
    operator: "decrease_pct",
    source: "direct_fetch",
    system: false,
    title: (p) =>
      p.unreachable
        ? "Sitemap unreachable"
        : `Sitemap URLs down ${v(p, "pct")}%`,
    fix: "Check that the sitemap is reachable and still lists the site's indexable pages.",
  },
  rank_drop_positions: {
    area: "rankings",
    metric: "position",
    scopeType: "keyword",
    comparison: "previous_snapshot",
    operator: "decrease_points",
    source: "rank_tracker",
    system: false,
    title: (p) =>
      `"${v(p, "keyword")}" dropped ${v(p, "drop")} positions (${v(p, "from")} → ${v(p, "to")})`,
    fix: "Compare the ranking page with the pages now above it, and check for recent changes to its content, title or internal links.",
  },
  rank_band_exit: {
    area: "rankings",
    metric: "position",
    scopeType: "keyword",
    comparison: "previous_snapshot",
    operator: "band_exit",
    source: "rank_tracker",
    system: false,
    title: (p) =>
      `"${v(p, "keyword")}" fell from TOP ${v(p, "from_band")} out of TOP ${v(p, "to_band")}`,
    fix: "Compare the ranking page with the pages now above it, and check for recent changes to its content, title or internal links.",
  },
  gsc_clicks_drop_pct: {
    area: "traffic",
    metric: "organic_clicks",
    scopeType: "project",
    comparison: "previous_period",
    operator: "decrease_pct",
    source: "gsc",
    system: false,
    title: (p) => `Search Console clicks down ${v(p, "pct")}%`,
    fix: "Open Search performance and compare pages and queries between the two periods to find where clicks were lost.",
  },
  ga_conversions_drop_pct: {
    area: "traffic",
    metric: "organic_key_events",
    scopeType: "project",
    comparison: "previous_period",
    operator: "decrease_pct",
    source: "ga4",
    system: false,
    title: (p) => `Organic key events down ${v(p, "pct")}%`,
    fix: "Check organic landing pages for lost traffic and confirm the key event tracking still fires.",
  },
  backlink_domain_lost_marked: {
    area: "backlinks",
    metric: "domain_lost",
    scopeType: "domain",
    comparison: "previous_snapshot",
    operator: "state_is",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) => `Lost link from ${v(p, "domain")} (${v(p, "reason")})`,
    fix: "Check whether the linking page still exists, and contact the site owner to restore the link.",
  },
  backlink_domains_lost_count: {
    area: "backlinks",
    metric: "lost_domains",
    scopeType: "project",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) =>
      `${v(p, "count")} referring domains lost in ${v(p, "days")} days`,
    fix: "Review the lost domains in Backlink changes and reach out to the most valuable ones.",
  },
  backlink_important_lost_count: {
    area: "backlinks",
    metric: "lost_important_domains",
    scopeType: "project",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) =>
      `${v(p, "count")} important referring domains lost in ${v(p, "days")} days`,
    fix: "Contact the owners of the lost important domains to restore the links.",
  },
  backlink_domains_lost_share: {
    area: "backlinks",
    metric: "lost_domains_share",
    scopeType: "project",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) =>
      `${v(p, "pct")}% of referring domains lost in ${v(p, "days")} days`,
    fix: "Look for a common cause (a site migration, removed pages, a lost partner) behind the lost domains.",
  },
  backlink_page_dofollow_lost: {
    area: "backlinks",
    metric: "lost_dofollow_links",
    scopeType: "page",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) =>
      `${v(p, "url")} lost ${v(p, "count")} dofollow links in ${v(p, "days")} days`,
    fix: "Check that the page still answers at the same URL, and contact the linking sites.",
  },
  backlink_page_links_drop_pct: {
    area: "backlinks",
    metric: "page_links",
    scopeType: "page",
    comparison: "previous_snapshot",
    operator: "decrease_pct",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) => `Links to ${v(p, "url")} down ${v(p, "pct")}%`,
    fix: "Check that the page still answers at the same URL, and review which links were lost.",
  },
  backlink_spam_spike: {
    area: "backlinks",
    metric: "new_spam_links",
    scopeType: "project",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_backlinks",
    system: false,
    title: (p) => `${v(p, "count")} new links from spam-flagged domains`,
    fix: "Review the new spam-flagged domains; consider a disavow file if the links look like an attack.",
  },
  perf_threshold: {
    area: "performance",
    metric: "lcp_ms",
    scopeType: "page",
    comparison: "absolute",
    operator: "above",
    source: "dataforseo_lighthouse",
    system: false,
    title: (p) => `${v(p, "label")} ${v(p, "value")} on ${v(p, "url")}`,
    fix: "Run a Lighthouse report for the page and fix the largest contributors to the failing metric.",
  },
  ai_visibility_drop_points: {
    area: "ai_visibility",
    metric: "brand_visibility",
    scopeType: "project",
    comparison: "previous_snapshot",
    operator: "decrease_points",
    source: "ai_visibility",
    system: false,
    title: (p) => `AI visibility down ${v(p, "points")} points`,
    fix: "Open AI Visibility and compare the answers that stopped mentioning the brand; check their cited sources.",
  },
  ssl_expiry_days: {
    area: "technical",
    metric: "ssl_days_left",
    scopeType: "project",
    comparison: "absolute",
    operator: "below",
    source: "ct_log",
    system: false,
    title: (p) => `SSL certificate expires in ${v(p, "days")} days`,
    fix: "Renew the certificate, or check why automatic renewal did not run.",
  },
  source_disconnected: {
    area: "traffic",
    metric: "source_connected",
    scopeType: "project",
    comparison: "absolute",
    operator: "state_is",
    source: "system",
    system: true,
    title: (p) => `${v(p, "source")} is disconnected`,
    fix: "Reconnect the data source in the project's integrations so monitoring can read it again.",
  },
  credit_limit_reached: {
    area: "technical",
    metric: "paid_run_skipped",
    scopeType: "project",
    comparison: "absolute",
    operator: "state_is",
    source: "system",
    system: true,
    title: (p) => `Paid monitoring paused: ${v(p, "reason")}`,
    fix: "Raise the project's monthly credit limit or add credits; paid monitors resume on their next schedule.",
  },
};

type ActionType = (typeof GROWTH_ACTION_TYPES)[number];

export const AREA_ACTION_TYPES: Record<Area, ActionType> = {
  technical: "technical",
  performance: "technical",
  rankings: "optimize",
  backlinks: "outreach",
  traffic: "other",
  ai_visibility: "facts",
};

/** Names shown for the metrics of threshold rules. */
export const METRIC_LABELS: Record<string, string> = {
  lcp_ms: "LCP",
  inp_ms: "INP",
  cls: "CLS",
  server_error_share: "Pages with server errors (%)",
  new_spam_links: "New links from spam-flagged domains",
  ssl_days_left: "Days until the certificate expires",
};

/**
 * Domain rank for "quality domain" in the backlink warning rule, on the
 * 0–100 scale the backlinks collector requests (300 on DataForSEO's 0–1000).
 */
export const QUALITY_DOMAIN_RANK = 30;

/** Spam score at or above which a new link counts as spam-flagged. */
export const SPAM_SCORE_THRESHOLD = 40;

/** Rank used when a tracked keyword is confirmed not found. */
export const NOT_FOUND_POSITION = 101;

export function incidentKeyFor(
  kind: RuleKind,
  scopeType: ScopeType,
  scopeKey: string,
  metric: string,
) {
  return kind === "perf_threshold"
    ? `${kind}:${scopeType}:${scopeKey}:${metric}`
    : `${kind}:${scopeType}:${scopeKey}`;
}
