import type {
  Area,
  BacklinkChangeKind,
  MonitorType,
  Preset,
  SkipReason,
} from "@/types/schemas/monitoring";

export const MONITOR_LABELS: Record<MonitorType, string> = {
  indexation: "Indexation",
  rankings: "Rankings",
  rankings_priority: "Priority keywords",
  search_console: "Search Console",
  analytics: "Google Analytics",
  backlinks: "Backlinks",
  performance: "Performance",
  ai_visibility: "AI Visibility",
  ssl: "SSL certificate",
};

export const MONITOR_DESCRIPTIONS: Record<MonitorType, string> = {
  indexation:
    "noindex, canonical, HTTP status, robots.txt and sitemap on priority pages.",
  rankings: "All tracked keywords, through the Rank Tracker.",
  rankings_priority: "Priority keywords checked every day.",
  search_console: "Clicks, impressions, CTR and position from final data.",
  analytics: "Organic sessions, key events, transactions and revenue.",
  backlinks: "New and lost links and referring domains.",
  performance: "LCP, INP and CLS on up to 10 priority pages.",
  ai_visibility: "Brand mentions from the AI Visibility tracker.",
  ssl: "Days until the site's certificate expires.",
};

export const PRESET_LABELS: Record<Preset, string> = {
  small_business: "Small business",
  ecommerce: "E-commerce",
  b2b: "B2B",
  local_business: "Local business",
  agency: "Agency",
};

export const AREA_LABELS: Record<Area, string> = {
  technical: "Technical",
  rankings: "Rankings",
  traffic: "Traffic",
  backlinks: "Backlinks",
  performance: "Performance",
  ai_visibility: "AI Visibility",
};

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  plan_required: "Skipped: paid monitors need a paid plan.",
  insufficient_credits: "Skipped: not enough credits.",
  project_limit: "Skipped: this project's monthly credit limit was reached.",
  source_disconnected: "Skipped: the data source is disconnected.",
  no_assets: "Skipped: add priority pages first.",
  paused: "Paused.",
};

export const RULE_KIND_LABELS: Record<string, string> = {
  page_noindex: "Priority page set to noindex",
  canonical_changed: "Canonical points elsewhere",
  robots_blocks_key_page: "robots.txt blocks a priority page",
  indexable_drop_pct: "Indexable pages drop (%)",
  server_error_key_page: "Server error on a key page (HTTP status)",
  server_error_share: "Share of pages with server errors (%)",
  home_redirect_host: "Home page redirects to another host",
  sitemap_drop_pct: "Sitemap URLs drop (%)",
  rank_drop_positions: "TOP 10 keyword drop (positions)",
  rank_band_exit: "Keyword falls out of TOP N",
  gsc_clicks_drop_pct: "Search Console clicks drop (%)",
  ga_conversions_drop_pct: "Organic key events drop (%)",
  backlink_domain_lost_marked: "Lost watched or important domain",
  backlink_domains_lost_count: "Referring domains lost in a week",
  backlink_important_lost_count: "Important domains lost in a week",
  backlink_domains_lost_share: "Share of referring domains lost (%)",
  backlink_page_dofollow_lost: "Dofollow links lost by a page in a week",
  backlink_page_links_drop_pct: "Links to a page drop (%)",
  backlink_spam_spike: "New links from spam-flagged domains",
  perf_threshold: "Core Web Vital above threshold",
  ai_visibility_drop_points: "AI visibility drop (points)",
  ssl_expiry_days: "SSL certificate expires within (days)",
  source_disconnected: "Data source disconnected",
  credit_limit_reached: "Paid monitoring paused",
};

export const formatDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

export const BACKLINK_CHANGE_LABELS: Record<BacklinkChangeKind, string> = {
  new_link: "New link",
  lost_link: "Lost link",
  new_domain: "New domain",
  lost_domain: "Lost domain",
  anchor_changed: "Anchor changed",
  target_changed: "Target changed",
  follow_changed: "Follow changed",
  broken: "Broken",
  spam_spike: "Spam spike",
};

/** Dashboard metric names and how to show their values. */
export const METRIC_LABELS: Record<
  string,
  { label: string; unit?: "%" | "ms" }
> = {
  indexable_pages: { label: "Indexable pages" },
  server_error_share: { label: "Pages with server errors", unit: "%" },
  sitemap_urls: { label: "Sitemap URLs" },
  ssl_days_left: { label: "Days until SSL expiry" },
  top3_keywords: { label: "Keywords in TOP 3" },
  top10_keywords: { label: "Keywords in TOP 10" },
  top20_keywords: { label: "Keywords in TOP 20" },
  organic_clicks: { label: "Clicks (last week)" },
  impressions: { label: "Impressions (last week)" },
  ctr: { label: "CTR", unit: "%" },
  average_position: { label: "Average position" },
  organic_sessions: { label: "Organic sessions" },
  organic_key_events: { label: "Organic key events" },
  referring_domains: { label: "Referring domains" },
  new_spam_links: { label: "New spam-flagged links" },
  performance_score: { label: "Lighthouse performance (mobile, avg)" },
  brand_visibility: { label: "Brand visibility" },
};

export const formatMetric = (metric: string, value: number | null) => {
  if (value === null) return "—";
  const unit = METRIC_LABELS[metric]?.unit;
  const rounded = Number.isInteger(value)
    ? String(value)
    : value.toFixed(metric === "cls" ? 2 : 1);
  return unit === "%"
    ? `${rounded}%`
    : unit === "ms"
      ? `${Math.round(value)} ms`
      : rounded;
};
