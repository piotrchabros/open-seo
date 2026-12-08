import { z } from "zod";

// SEO monitoring: recurring monitors, measurements, threshold rules and
// incidents per project. Enum columns are plain text checked by these lists.

export const MONITOR_TYPES = [
  "indexation",
  "rankings",
  "rankings_priority",
  "search_console",
  "analytics",
  "backlinks",
  "performance",
  "ai_visibility",
  "ssl",
] as const;
export type MonitorType = (typeof MONITOR_TYPES)[number];

export const MONITOR_FREQUENCIES = ["daily", "weekly"] as const;
export type MonitorFrequency = (typeof MONITOR_FREQUENCIES)[number];

/** FR-001: the frequencies each monitor may run at. The first is the default. */
export const MONITOR_ALLOWED_FREQUENCIES: Record<
  MonitorType,
  readonly MonitorFrequency[]
> = {
  indexation: ["daily"],
  rankings: ["weekly", "daily"],
  rankings_priority: ["daily"],
  search_console: ["daily"],
  analytics: ["daily"],
  backlinks: ["weekly"],
  performance: ["weekly"],
  ai_visibility: ["weekly"],
  ssl: ["daily"],
};

/** Monitors that spend credits; the cost preview covers these (FR-090). */
export const PAID_MONITORS: readonly MonitorType[] = [
  "rankings",
  "rankings_priority",
  "backlinks",
  "performance",
  "ai_visibility",
];

export const MONITOR_RUN_TRIGGERS = [
  "scheduled",
  "manual",
  "rank_run",
  "ai_run",
] as const;

export const MONITOR_RUN_STATUSES = [
  "running",
  "complete",
  "partial",
  "failed",
  "skipped",
] as const;
export type MonitorRunStatus = (typeof MONITOR_RUN_STATUSES)[number];

export const SKIP_REASONS = [
  "plan_required",
  "insufficient_credits",
  "project_limit",
  "source_disconnected",
  "no_assets",
  "paused",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const DATA_QUALITY = ["complete", "partial", "failed"] as const;
export type DataQuality = (typeof DATA_QUALITY)[number];

export const AREAS = [
  "technical",
  "rankings",
  "traffic",
  "backlinks",
  "performance",
  "ai_visibility",
] as const;
export type Area = (typeof AREAS)[number];

export const SCOPE_TYPES = [
  "project",
  "page",
  "keyword",
  "keyword_group",
  "prompt_group",
  "domain",
] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const ASSET_TYPES = [
  "page",
  "keyword",
  "keyword_group",
  "prompt_group",
  "competitor",
] as const;

export const DOMAIN_MARKS = ["watched", "important", "excluded"] as const;
export type DomainMark = (typeof DOMAIN_MARKS)[number];

export const BACKLINK_CHANGE_KINDS = [
  "new_link",
  "lost_link",
  "new_domain",
  "lost_domain",
  "anchor_changed",
  "target_changed",
  "follow_changed",
  "broken",
  "spam_spike",
] as const;
export type BacklinkChangeKind = (typeof BACKLINK_CHANGE_KINDS)[number];

export const RULE_KINDS = [
  "page_noindex",
  "canonical_changed",
  "robots_blocks_key_page",
  "indexable_drop_pct",
  "server_error_key_page",
  "server_error_share",
  "home_redirect_host",
  "sitemap_drop_pct",
  "rank_drop_positions",
  "rank_band_exit",
  "gsc_clicks_drop_pct",
  "ga_conversions_drop_pct",
  "backlink_domain_lost_marked",
  "backlink_domains_lost_count",
  "backlink_important_lost_count",
  "backlink_domains_lost_share",
  "backlink_page_dofollow_lost",
  "backlink_page_links_drop_pct",
  "backlink_spam_spike",
  "perf_threshold",
  "ai_visibility_drop_points",
  "ssl_expiry_days",
  "source_disconnected",
  "credit_limit_reached",
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export const COMPARISONS = [
  "previous_period",
  "baseline",
  "previous_snapshot",
  "absolute",
] as const;
export type Comparison = (typeof COMPARISONS)[number];

export const OPERATORS = [
  "above",
  "below",
  "decrease_pct",
  "increase_pct",
  "decrease_points",
  "increase_points",
  "band_exit",
  "state_is",
] as const;
export type Operator = (typeof OPERATORS)[number];

export const SEVERITIES = ["critical", "warning"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const PRESETS = [
  "small_business",
  "ecommerce",
  "b2b",
  "local_business",
  "agency",
] as const;
export type Preset = (typeof PRESETS)[number];

/** Muted is `muted_until > now`, not a status, so a muted incident keeps its working status. */
export const INCIDENT_STATUSES = [
  "detected",
  "acknowledged",
  "in_progress",
  "resolved",
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const RESOLUTION_REASONS = [
  "recovered",
  "rule_removed",
  "asset_removed",
  "manual",
] as const;
export type ResolutionReason = (typeof RESOLUTION_REASONS)[number];

export const INCIDENT_EVENT_KINDS = [
  "detected",
  "updated",
  "escalated",
  "status_changed",
  "assigned",
  "muted",
  "reopened",
  "resolved",
  "action_created",
] as const;
export type IncidentEventKind = (typeof INCIDENT_EVENT_KINDS)[number];

export const EVIDENCE_KINDS = [
  "http_response",
  "directive",
  "canonical",
  "robots_rule",
  "ranking",
  "metric",
  "backlink_change",
  "url",
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const NOTIFICATION_KINDS = [
  "incident_new",
  "incident_escalated",
  "incident_assigned",
  "incident_recovered",
  "system",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const SEVERITY_FILTERS = ["all", "critical", "off"] as const;
export type SeverityFilter = (typeof SEVERITY_FILTERS)[number];

export const METRIC_SOURCES = [
  "gsc",
  "ga4",
  "rank_tracker",
  "dataforseo_backlinks",
  "direct_fetch",
  "dataforseo_lighthouse",
  "ai_visibility",
  "ct_log",
  "system",
] as const;
export type MetricSource = (typeof METRIC_SOURCES)[number];

// ---------------------------------------------------------------------------
// Inputs (server functions). projectId is added by each server function.

const isoDate = z.iso.datetime({ offset: true });

export const monitorSettingSchema = z.object({
  type: z.enum(MONITOR_TYPES),
  enabled: z.boolean(),
  frequency: z.enum(MONITOR_FREQUENCIES),
});
export type MonitorSetting = z.infer<typeof monitorSettingSchema>;

export const costDraftSchema = z.object({
  monitors: z.array(monitorSettingSchema).max(MONITOR_TYPES.length),
  priorityKeywordIds: z.array(z.string().min(1)).max(500).optional(),
  priorityPageCount: z.number().int().min(0).max(200).optional(),
  watchedDomainCount: z.number().int().min(0).max(5000).optional(),
});
export type CostDraft = z.infer<typeof costDraftSchema>;

export const saveSetupSchema = z.object({
  enabled: z.boolean(),
  timezone: z.string().min(1).max(64),
  preset: z.enum(PRESETS),
  monthlyCreditLimit: z.number().int().min(0).max(10_000_000).nullable(),
  monitors: z.array(monitorSettingSchema).max(MONITOR_TYPES.length),
  responsibleUserIds: z.array(z.string().min(1)).min(1).max(20),
  estimateSeen: z.object({ totalMonthlyCredits: z.number().min(0) }),
});
export type SaveSetupInput = z.infer<typeof saveSetupSchema>;

export const saveAssetsSchema = z.object({
  pages: z
    .array(
      z.object({
        url: z.string().min(1).max(2048),
        isMoneyPage: z.boolean(),
        priority: z.number().int().min(1).max(3),
      }),
    )
    .max(100),
  keywordIds: z.array(z.string().min(1)).max(500),
  newKeywords: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  keywordGroups: z.array(z.string().min(1).max(100)).max(50),
  promptGroups: z.array(z.string().min(1).max(100)).max(50),
});
export type SaveAssetsInput = z.infer<typeof saveAssetsSchema>;

export const saveDomainMarksSchema = z.object({
  marks: z
    .array(
      z.object({
        domain: z.string().trim().min(1).max(253),
        mark: z.enum(DOMAIN_MARKS).nullable(),
      }),
    )
    .min(1)
    .max(500),
});

export const saveRuleSchema = z.union([
  z.object({
    ruleId: z.string().min(1),
    resetToPreset: z.literal(true),
  }),
  z.object({
    ruleId: z.string().min(1),
    thresholdValue: z.number().min(0).max(1_000_000).optional(),
    minimumSample: z.number().min(0).max(100_000_000).nullable().optional(),
    cooldownHours: z
      .number()
      .int()
      .min(0)
      .max(24 * 90)
      .optional(),
    enabled: z.boolean().optional(),
    mutedUntil: isoDate.nullable().optional(),
  }),
]);
export type SaveRuleInput = z.infer<typeof saveRuleSchema>;

export const runMonitorNowSchema = z.object({
  monitor: z.enum(MONITOR_TYPES),
  maxCostCredits: z.number().min(0),
});

export const incidentFiltersSchema = z.object({
  projectId: z.string().min(1).optional(),
  severity: z.array(z.enum(SEVERITIES)).optional(),
  area: z.array(z.enum(AREAS)).optional(),
  status: z.array(z.enum(INCIDENT_STATUSES)).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  assignee: z.string().min(1).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type IncidentFilters = z.infer<typeof incidentFiltersSchema>;

export const updateIncidentSchema = z.object({
  incidentId: z.string().min(1),
  status: z.enum(INCIDENT_STATUSES).optional(),
  assigneeUserId: z.string().min(1).nullable().optional(),
  mutedUntil: isoDate.nullable().optional(),
});
export type UpdateIncidentInput = z.infer<typeof updateIncidentSchema>;

export const backlinkChangeFiltersSchema = z.object({
  kind: z.array(z.enum(BACKLINK_CHANGE_KINDS)).optional(),
  domain: z.string().trim().min(1).max(253).optional(),
  targetUrl: z.string().min(1).max(2048).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type BacklinkChangeFilters = z.infer<typeof backlinkChangeFiltersSchema>;

export const notificationPreferencesSchema = z.object({
  inApp: z.enum(SEVERITY_FILTERS),
  email: z.enum(SEVERITY_FILTERS),
  weeklyDigest: z.boolean(),
  subscribedProjectIds: z.array(z.string().min(1)).max(500),
});
export type NotificationPreferencesInput = z.infer<
  typeof notificationPreferencesSchema
>;

/** Alert center search params; invalid values fall back to "no filter". */
export const alertsSearchSchema = z.object({
  project: z.string().min(1).optional().catch(undefined),
  severity: z.enum(SEVERITIES).optional().catch(undefined),
  area: z.enum(AREAS).optional().catch(undefined),
  status: z.enum(INCIDENT_STATUSES).optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  assignee: z.string().min(1).max(200).optional().catch(undefined),
  /** The open incident, as `projectId:incidentId`. */
  incident: z.string().min(1).max(200).optional().catch(undefined),
});
export type AlertsSearch = z.infer<typeof alertsSearchSchema>;
