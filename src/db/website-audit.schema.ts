import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { ERROR_CODES } from "@/shared/error-codes";
import { PLUGIN_STATUSES } from "@/types/schemas/websiteAuditSecurity";
import { WEBSITE_AUDIT_KEYWORD_KINDS } from "@/types/schemas/websiteAuditVisibility";
import { aiRuns } from "./ai-visibility.schema";
import { projects } from "./app.schema";
import { audits } from "./audit.schema";
import { brandAnalysisRuns } from "./brand-analysis.schema";
import { readinessAudits } from "./readiness.schema";
import { reports } from "./reports.schema";

// Website audits: one row ties a project's site audit, readiness audit and AI
// visibility run together with the start-time data (organic summary, backlinks,
// security checks). Keywords, competitors, plugins and per-section errors are
// child rows, scoped through the parent's project_id.
export const websiteAudits = sqliteTable(
  "website_audits",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    host: text("host").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    maxPages: integer("max_pages").notNull(),
    siteAuditId: text("site_audit_id").references(() => audits.id, {
      onDelete: "set null",
    }),
    readinessAuditId: text("readiness_audit_id").references(
      () => readinessAudits.id,
      { onDelete: "set null" },
    ),
    aiRunId: text("ai_run_id").references(() => aiRuns.id, {
      onDelete: "set null",
    }),
    brandAnalysisPlanned: integer("brand_analysis_planned", { mode: "boolean" })
      .notNull()
      .default(false),
    brandAnalysisRunId: text("brand_analysis_run_id").references(
      () => brandAnalysisRuns.id,
      { onDelete: "set null" },
    ),
    // Why the brand analysis follow-up could not start, as an ErrorCode.
    brandAnalysisError: text("brand_analysis_error", { enum: ERROR_CODES }),
    reportId: text("report_id").references(() => reports.id, {
      onDelete: "set null",
    }),
    estimatedCostUsd: real("estimated_cost_usd"),
    capUsd: real("cap_usd"),
    organicTraffic: real("organic_traffic"),
    organicKeywords: integer("organic_keywords"),
    top3: integer("top3"),
    top10: integer("top10"),
    top50: integer("top50"),
    aiOverviewCitedKeywords: integer("ai_overview_cited_keywords"),
    backlinks: integer("backlinks"),
    referringDomains: integer("referring_domains"),
    backlinkRank: integer("backlink_rank"),
    referringPages: integer("referring_pages"),
    brokenBacklinks: integer("broken_backlinks"),
    // DataForSEO's 0-100 spam score of the links pointing at the site
    backlinksSpamScore: integer("backlinks_spam_score"),
    // From the year of backlink history: the count a year ago, and the
    // referring domains gained and lost since
    referringDomainsYearAgo: integer("referring_domains_year_ago"),
    newReferringDomainsYear: integer("new_referring_domains_year"),
    lostReferringDomainsYear: integer("lost_referring_domains_year"),
    // The anchor sample: the strongest link of each of up to 100 domains
    backlinkSampleDomains: integer("backlink_sample_domains"),
    backlinkSampleDofollow: integer("backlink_sample_dofollow"),
    securityChecked: integer("security_checked", { mode: "boolean" })
      .notNull()
      .default(false),
    httpsServed: integer("https_served", { mode: "boolean" }),
    httpRedirectsToHttps: integer("http_redirects_to_https", {
      mode: "boolean",
    }),
    certNotAfter: text("cert_not_after"),
    certError: text("cert_error"),
    wordpressDetected: integer("wordpress_detected", { mode: "boolean" }),
    wpVersionOnSite: text("wp_version_on_site"),
    wpVersionExposed: integer("wp_version_exposed", { mode: "boolean" }),
    wpLatestVersion: text("wp_latest_version"),
    xmlrpcEnabled: integer("xmlrpc_enabled", { mode: "boolean" }),
    debugLogExposed: integer("debug_log_exposed", { mode: "boolean" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("website_audits_project_created_idx").on(t.projectId, t.createdAt),
    index("website_audits_site_audit_idx").on(t.siteAuditId),
    index("website_audits_ai_run_idx").on(t.aiRunId),
  ],
);

export const websiteAuditKeywords = sqliteTable(
  "website_audit_keywords",
  {
    id: text("id").primaryKey(),
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: WEBSITE_AUDIT_KEYWORD_KINDS }).notNull(),
    rank: integer("rank").notNull(),
    seed: text("seed"),
    keyword: text("keyword").notNull(),
    position: integer("position"),
    searchVolume: integer("search_volume"),
    difficulty: integer("difficulty"),
    url: text("url"),
    etv: real("etv"),
  },
  (t) => [
    index("website_audit_keywords_audit_kind_rank_idx").on(
      t.websiteAuditId,
      t.kind,
      t.rank,
    ),
  ],
);

export const websiteAuditCompetitors = sqliteTable(
  "website_audit_competitors",
  {
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    rank: integer("rank").notNull(),
    avgPosition: real("avg_position"),
    sharedKeywords: integer("shared_keywords"),
    organicKeywords: integer("organic_keywords"),
    // Rank buckets are null beyond the first 5 competitors.
    top3: integer("top3"),
    top10: integer("top10"),
    top50: integer("top50"),
    // Backlink summary, null beyond the first 3 competitors.
    backlinks: integer("backlinks"),
    referringDomains: integer("referring_domains"),
    backlinkRank: integer("backlink_rank"),
  },
  (t) => [primaryKey({ columns: [t.websiteAuditId, t.domain] })],
);

// The strongest referring domains, by domain rank.
export const websiteAuditReferringDomains = sqliteTable(
  "website_audit_referring_domains",
  {
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    rank: integer("rank").notNull(),
    backlinks: integer("backlinks"),
    domainRank: integer("domain_rank"),
    spamScore: integer("spam_score"),
    firstSeen: text("first_seen"),
  },
  (t) => [primaryKey({ columns: [t.websiteAuditId, t.domain] })],
);

// Link texts in the anchor sample, by how many domains use them.
export const websiteAuditAnchors = sqliteTable(
  "website_audit_anchors",
  {
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    anchor: text("anchor").notNull(),
    domains: integer("domains").notNull(),
    dofollowDomains: integer("dofollow_domains").notNull(),
  },
  (t) => [primaryKey({ columns: [t.websiteAuditId, t.rank] })],
);

export const websiteAuditPlugins = sqliteTable(
  "website_audit_plugins",
  {
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    version: text("version"),
    latestVersion: text("latest_version"),
    status: text("status", { enum: PLUGIN_STATUSES }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.websiteAuditId, t.slug] })],
);

export const websiteAuditErrors = sqliteTable(
  "website_audit_errors",
  {
    websiteAuditId: text("website_audit_id")
      .notNull()
      .references(() => websiteAudits.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    message: text("message").notNull(),
  },
  (t) => [primaryKey({ columns: [t.websiteAuditId, t.section] })],
);
