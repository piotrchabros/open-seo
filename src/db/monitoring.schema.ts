/* eslint-disable max-lines -- monitoring table declarations */
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  AREAS,
  ASSET_TYPES,
  BACKLINK_CHANGE_KINDS,
  COMPARISONS,
  DATA_QUALITY,
  DOMAIN_MARKS,
  EVIDENCE_KINDS,
  INCIDENT_EVENT_KINDS,
  INCIDENT_STATUSES,
  METRIC_SOURCES,
  MONITOR_FREQUENCIES,
  MONITOR_RUN_STATUSES,
  MONITOR_RUN_TRIGGERS,
  MONITOR_TYPES,
  NOTIFICATION_KINDS,
  OPERATORS,
  PRESETS,
  RESOLUTION_REASONS,
  RULE_KINDS,
  SCOPE_TYPES,
  SEVERITIES,
  SEVERITY_FILTERS,
  SKIP_REASONS,
} from "@/types/schemas/monitoring";
import { projects, rankTrackingKeywords } from "./app.schema";
import { growthActions } from "./growth-actions.schema";

// SEO monitoring. A profile per project, a schedule per monitor, runs that
// store measurements, threshold rules, and incidents with evidence and an
// append-only event history. Backlinks keep their current state plus a change
// log instead of weekly copies. User ids have no FK, as elsewhere: they are
// validated against current members on write.

export const monitoringProfiles = sqliteTable("monitoring_profiles", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  // IANA name.
  timezone: text("timezone").notNull().default("UTC"),
  baselineWindowDays: integer("baseline_window_days").notNull().default(28),
  // Null means no project limit.
  monthlyCreditLimit: integer("monthly_credit_limit"),
  preset: text("preset", { enum: PRESETS }).notNull(),
  // No incidents before this.
  graceUntil: text("grace_until"),
  // Tracker schedules before monitoring raised them; restored on disable.
  previousRankInterval: text("previous_rank_interval", {
    enum: ["daily", "weekly", "monthly", "manual"],
  }),
  previousAiInterval: text("previous_ai_interval", {
    enum: ["daily", "weekly", "monthly"],
  }),
  enabledByUserId: text("enabled_by_user_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const monitorSchedules = sqliteTable(
  "monitor_schedules",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    monitor: text("monitor", { enum: MONITOR_TYPES }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    frequency: text("frequency", { enum: MONITOR_FREQUENCIES }).notNull(),
    nextCheckAt: text("next_check_at"),
    lastSuccessAt: text("last_success_at"),
    // First complete run since enabling; it creates no incidents.
    baselineRunId: text("baseline_run_id"),
    lastSkipReason: text("last_skip_reason", { enum: SKIP_REASONS }),
    // Last estimate for one run, used by the cost preview and the limit check.
    lastEstimatedCredits: integer("last_estimated_credits"),
  },
  (t) => [
    uniqueIndex("monitor_schedules_project_monitor_unique").on(
      t.projectId,
      t.monitor,
    ),
    index("monitor_schedules_due_idx").on(t.enabled, t.nextCheckAt),
  ],
);

export const monitoredAssets = sqliteTable(
  "monitored_assets",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    type: text("type", { enum: ASSET_TYPES }).notNull(),
    url: text("url"),
    // canonicalUrlKey(url), for pages.
    urlKey: text("url_key"),
    isHome: integer("is_home", { mode: "boolean" }).notNull().default(false),
    isMoneyPage: integer("is_money_page", { mode: "boolean" })
      .notNull()
      .default(false),
    rankKeywordId: text("rank_keyword_id").references(
      () => rankTrackingKeywords.id,
      { onDelete: "cascade" },
    ),
    keywordGroup: text("keyword_group"),
    aiPromptGroup: text("ai_prompt_group"),
    competitorDomain: text("competitor_domain"),
    // 1 (highest) to 3.
    priority: integer("priority").notNull().default(2),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("monitored_assets_project_url_unique").on(
      t.projectId,
      t.urlKey,
    ),
    uniqueIndex("monitored_assets_project_keyword_unique").on(
      t.projectId,
      t.rankKeywordId,
    ),
    index("monitored_assets_project_type_idx").on(t.projectId, t.type),
  ],
);

export const projectResponsibleMembers = sqliteTable(
  "project_responsible_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    // 0 is the default assignee of new incidents.
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index("project_responsible_members_user_idx").on(t.userId),
  ],
);

export const monitoringSubscriptions = sqliteTable(
  "monitoring_subscriptions",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index("monitoring_subscriptions_user_idx").on(t.userId),
  ],
);

export const monitoringNotificationPreferences = sqliteTable(
  "monitoring_notification_preferences",
  {
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    inApp: text("in_app", { enum: SEVERITY_FILTERS }).notNull().default("all"),
    email: text("email", { enum: SEVERITY_FILTERS })
      .notNull()
      .default("critical"),
    weeklyDigest: integer("weekly_digest", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

export const thresholdRules = sqliteTable(
  "threshold_rules",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: RULE_KINDS }).notNull(),
    area: text("area", { enum: AREAS }).notNull(),
    severity: text("severity", { enum: SEVERITIES }).notNull(),
    // perf_threshold has one rule per metric and severity.
    metric: text("metric").notNull(),
    scopeType: text("scope_type", { enum: SCOPE_TYPES }).notNull(),
    comparison: text("comparison", { enum: COMPARISONS }).notNull(),
    operator: text("operator", { enum: OPERATORS }).notNull(),
    windowDays: integer("window_days"),
    thresholdValue: real("threshold_value").notNull(),
    minimumSample: real("minimum_sample"),
    cooldownHours: integer("cooldown_hours").notNull(),
    // Null when the rule is not from a preset; edited when it differs.
    presetValue: real("preset_value"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    mutedUntil: text("muted_until"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("threshold_rules_project_kind_unique").on(
      t.projectId,
      t.kind,
      t.severity,
      t.metric,
    ),
  ],
);

export const monitorRuns = sqliteTable(
  "monitor_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    monitor: text("monitor", { enum: MONITOR_TYPES }).notNull(),
    trigger: text("trigger", { enum: MONITOR_RUN_TRIGGERS }).notNull(),
    status: text("status", { enum: MONITOR_RUN_STATUSES }).notNull(),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    errorMessage: text("error_message"),
    estimatedCredits: integer("estimated_credits"),
    creditsUsed: integer("credits_used").notNull().default(0),
    // The rank_check_runs or ai_runs id this run evaluated.
    sourceRunId: text("source_run_id"),
  },
  (t) => [
    index("monitor_runs_project_monitor_started_idx").on(
      t.projectId,
      t.monitor,
      t.startedAt,
    ),
    index("monitor_runs_started_idx").on(t.startedAt),
  ],
);

export const metricSnapshots = sqliteTable(
  "metric_snapshots",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull()
      .references(() => monitorRuns.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    scopeType: text("scope_type", { enum: SCOPE_TYPES }).notNull(),
    // "project", an asset id, a rank keyword id or a domain.
    scopeKey: text("scope_key").notNull(),
    assetId: text("asset_id").references(() => monitoredAssets.id, {
      onDelete: "set null",
    }),
    collectedAt: text("collected_at").notNull(),
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    // Null means no value, such as a keyword not found.
    value: real("value"),
    // State metrics: directive, canonical target, final host.
    textValue: text("text_value"),
    previousValue: real("previous_value"),
    sampleSize: real("sample_size"),
    source: text("source", { enum: METRIC_SOURCES }).notNull(),
    dataQuality: text("data_quality", { enum: DATA_QUALITY }).notNull(),
  },
  (t) => [
    index("metric_snapshots_lookup_idx").on(
      t.projectId,
      t.metric,
      t.scopeKey,
      t.collectedAt,
    ),
    index("metric_snapshots_run_idx").on(t.runId),
    index("metric_snapshots_collected_idx").on(t.collectedAt),
  ],
);

export const monitoredBacklinkDomains = sqliteTable(
  "monitored_backlink_domains",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    mark: text("mark", { enum: DOMAIN_MARKS }),
    rank: integer("rank"),
    backlinksCount: integer("backlinks_count").notNull().default(0),
    spamScore: integer("spam_score"),
    providerFirstSeen: text("provider_first_seen"),
    firstSeenRunId: text("first_seen_run_id"),
    lastSeenRunId: text("last_seen_run_id"),
    // Set when a complete referring-domain list no longer has it.
    lostRunId: text("lost_run_id"),
  },
  (t) => [
    uniqueIndex("monitored_backlink_domains_project_domain_unique").on(
      t.projectId,
      t.domain,
    ),
  ],
);

export const monitoredBacklinks = sqliteTable(
  "monitored_backlinks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domainId: text("domain_id")
      .notNull()
      .references(() => monitoredBacklinkDomains.id, { onDelete: "cascade" }),
    sourceUrl: text("source_url").notNull(),
    targetUrl: text("target_url").notNull(),
    anchor: text("anchor"),
    dofollow: integer("dofollow", { mode: "boolean" }).notNull(),
    isBroken: integer("is_broken", { mode: "boolean" })
      .notNull()
      .default(false),
    spamScore: integer("spam_score"),
    providerFirstSeen: text("provider_first_seen"),
    providerLastSeen: text("provider_last_seen"),
    firstSeenRunId: text("first_seen_run_id"),
    lastSeenRunId: text("last_seen_run_id"),
    // Lost only when the provider reports it lost or its domain is lost.
    lostRunId: text("lost_run_id"),
    // False when the link left the per-domain sample while still live.
    inSample: integer("in_sample", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [
    uniqueIndex("monitored_backlinks_project_link_unique").on(
      t.projectId,
      t.sourceUrl,
      t.targetUrl,
    ),
    index("monitored_backlinks_domain_idx").on(t.domainId),
  ],
);

export const backlinkChanges = sqliteTable(
  "backlink_changes",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull()
      .references(() => monitorRuns.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: BACKLINK_CHANGE_KINDS }).notNull(),
    domainId: text("domain_id").references(() => monitoredBacklinkDomains.id, {
      onDelete: "cascade",
    }),
    backlinkId: text("backlink_id").references(() => monitoredBacklinks.id, {
      onDelete: "set null",
    }),
    // Display strings only.
    oldValue: text("old_value"),
    newValue: text("new_value"),
    detectedAt: text("detected_at").notNull(),
  },
  (t) => [
    index("backlink_changes_project_detected_idx").on(
      t.projectId,
      t.detectedAt,
    ),
    index("backlink_changes_project_kind_idx").on(t.projectId, t.kind),
    index("backlink_changes_run_idx").on(t.runId),
  ],
);

export const alertIncidents = sqliteTable(
  "alert_incidents",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    ruleId: text("rule_id").references(() => thresholdRules.id, {
      onDelete: "set null",
    }),
    ruleKind: text("rule_kind", { enum: RULE_KINDS }).notNull(),
    area: text("area", { enum: AREAS }).notNull(),
    // kind:scope_type:scope_key, one open incident per key.
    incidentKey: text("incident_key").notNull(),
    scopeType: text("scope_type", { enum: SCOPE_TYPES }).notNull(),
    scopeKey: text("scope_key").notNull(),
    assetId: text("asset_id").references(() => monitoredAssets.id, {
      onDelete: "set null",
    }),
    status: text("status", { enum: INCIDENT_STATUSES }).notNull(),
    severity: text("severity", { enum: SEVERITIES }).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    metric: text("metric").notNull(),
    currentValue: real("current_value"),
    baselineValue: real("baseline_value"),
    delta: real("delta"),
    comparison: text("comparison", { enum: COMPARISONS }).notNull(),
    comparisonStart: text("comparison_start"),
    comparisonEnd: text("comparison_end"),
    source: text("source", { enum: METRIC_SOURCES }).notNull(),
    suggestedFix: text("suggested_fix").notNull(),
    detectedAt: text("detected_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    resolvedAt: text("resolved_at"),
    resolvedValue: real("resolved_value"),
    resolutionReason: text("resolution_reason", { enum: RESOLUTION_REASONS }),
    mutedUntil: text("muted_until"),
    assigneeUserId: text("assignee_user_id"),
    actionId: text("action_id").references(() => growthActions.id, {
      onDelete: "set null",
    }),
    lastRunId: text("last_run_id").references(() => monitorRuns.id, {
      onDelete: "set null",
    }),
    // Last severity notified; escalation notifies only when it rises.
    notifiedSeverity: text("notified_severity", { enum: SEVERITIES }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("alert_incidents_open_key_unique")
      .on(t.projectId, t.incidentKey)
      .where(sql`${t.status} <> 'resolved'`),
    index("alert_incidents_project_status_idx").on(
      t.projectId,
      t.status,
      t.severity,
    ),
    index("alert_incidents_assignee_idx").on(t.assigneeUserId, t.status),
    index("alert_incidents_key_resolved_idx").on(
      t.projectId,
      t.incidentKey,
      t.resolvedAt,
    ),
  ],
);

export const incidentEvidence = sqliteTable(
  "incident_evidence",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => alertIncidents.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: EVIDENCE_KINDS }).notNull(),
    label: text("label").notNull(),
    valueText: text("value_text").notNull(),
    href: text("href"),
    backlinkChangeId: text("backlink_change_id").references(
      () => backlinkChanges.id,
      { onDelete: "set null" },
    ),
    observedAt: text("observed_at").notNull(),
  },
  (t) => [index("incident_evidence_incident_idx").on(t.incidentId)],
);

export const incidentEvents = sqliteTable(
  "incident_events",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => alertIncidents.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: INCIDENT_EVENT_KINDS }).notNull(),
    // Null is the system.
    actorUserId: text("actor_user_id"),
    fromValue: text("from_value"),
    toValue: text("to_value"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("incident_events_incident_created_idx").on(t.incidentId, t.createdAt),
  ],
);

export const monitoringNotifications = sqliteTable(
  "monitoring_notifications",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    // Groups one run's notifications; null for assignment and system notices.
    runId: text("run_id"),
    // Makes grouping idempotent across retries: run id, or a unique key.
    groupKey: text("group_key").notNull(),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
    emailedAt: text("emailed_at"),
  },
  (t) => [
    uniqueIndex("monitoring_notifications_group_unique").on(
      t.userId,
      t.groupKey,
      t.kind,
    ),
    index("monitoring_notifications_user_created_idx").on(
      t.userId,
      t.organizationId,
      t.createdAt,
    ),
    index("monitoring_notifications_created_idx").on(t.createdAt),
  ],
);

export const monitoringNotificationIncidents = sqliteTable(
  "monitoring_notification_incidents",
  {
    notificationId: text("notification_id")
      .notNull()
      .references(() => monitoringNotifications.id, { onDelete: "cascade" }),
    incidentId: text("incident_id")
      .notNull()
      .references(() => alertIncidents.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.notificationId, t.incidentId] }),
    index("monitoring_notification_incidents_incident_idx").on(t.incidentId),
  ],
);

export const monitoringHealthScores = sqliteTable(
  "monitoring_health_scores",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // YYYY-MM-DD in the profile time zone.
    day: text("day").notNull(),
    score: integer("score").notNull(),
    // Null means the area is not covered.
    technical: integer("technical"),
    rankings: integer("rankings"),
    traffic: integer("traffic"),
    backlinks: integer("backlinks"),
    performance: integer("performance"),
    aiVisibility: integer("ai_visibility"),
    capIncidentId: text("cap_incident_id"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.day] })],
);
