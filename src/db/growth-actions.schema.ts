import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  ACTION_ACTOR_KINDS,
  ACTION_EVENT_REASONS,
  ACTION_EVIDENCE_KINDS,
  ACTION_PROVENANCES,
  ACTION_RETURN_REASONS,
  ACTION_SOURCE_KINDS,
  ACTION_SOURCE_STATES,
  ACTION_TARGET_KINDS,
  EFFORT_LEVELS,
  GROWTH_ACTION_ORIGINS,
  GROWTH_ACTION_STATUSES,
  GROWTH_ACTION_TYPES,
  IMPACT_METRICS,
  MEASUREMENT_REASONS,
  MEASUREMENT_STATUSES,
  OPPORTUNITY_LEVELS,
  RECHECK_OUTCOMES,
  RECHECK_STATUSES,
} from "@/types/schemas/growthActions";
import {
  CONTENT_TOPIC_ORIGINS,
  CONTENT_TOPIC_STATUSES,
  TOPIC_REASON_KEYS,
  TOPIC_RECOMMENDATIONS,
} from "@/types/schemas/contentPlan";
import { aiObservations, aiPrompts } from "./ai-visibility.schema";
import { projects } from "./app.schema";
import { audits } from "./audit.schema";
import { brandAnalysisStatements } from "./brand-analysis.schema";
import { citedPages } from "./cited-pages.schema";
import { contentItems, contentRecommendations } from "./content.schema";
import { schemaRecommendations } from "./schema-markup.schema";

// Growth actions: one row per thing to do for a project. Sources link an
// action back to the findings that raised it, targets name what it is about,
// evidence keeps text snapshots that outlive their source, and events are the
// append-only status history.
export const growthSettings = sqliteTable("growth_settings", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  // Oldest-first ordering for the daily sync.
  actionsSyncedAt: text("actions_synced_at"),
  // Search Console period for the content plan: 28, 90 or 180.
  cannibalizationDays: integer("cannibalization_days").notNull().default(90),
  // Content plan topics per month, 1 to 60; the UI shows 4 when null.
  monthlyCapacity: integer("monthly_capacity"),
});

export const growthActions = sqliteTable(
  "growth_actions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Names the problem plus its target, not the source. Built only in shared/action-keys.
    dedupeKey: text("dedupe_key").notNull(),
    type: text("type", { enum: GROWTH_ACTION_TYPES }).notNull(),
    origin: text("origin", { enum: GROWTH_ACTION_ORIGINS }).notNull(),
    status: text("status", { enum: GROWTH_ACTION_STATUSES }).notNull(),
    title: text("title").notNull(),
    theme: text("theme").notNull(),
    reason: text("reason").notNull(),
    steps: text("steps").notNull(),
    // Effective levels shown to the user.
    opportunity: text("opportunity", { enum: OPPORTUNITY_LEVELS }).notNull(),
    effort: text("effort", { enum: EFFORT_LEVELS }).notNull(),
    // Rule-computed level; null for user-created actions.
    systemOpportunity: text("system_opportunity", {
      enum: OPPORTUNITY_LEVELS,
    }),
    score: integer("score"),
    // 0 to 1; null means missing, never shown as 0.
    factorDemand: real("factor_demand"),
    factorGap: real("factor_gap"),
    factorBusiness: real("factor_business"),
    factorConfidence: real("factor_confidence"),
    smallSample: integer("small_sample", { mode: "boolean" })
      .notNull()
      .default(false),
    // Freeze the text, or the rating, against import.
    textEditedAt: text("text_edited_at"),
    ratingEditedAt: text("rating_edited_at"),
    // User ids without a FK; validated against current members on write.
    assigneeUserId: text("assignee_user_id"),
    createdByUserId: text("created_by_user_id"),
    dueDate: text("due_date"),
    // Claimed only while null.
    contentItemId: text("content_item_id").references(() => contentItems.id, {
      onDelete: "set null",
    }),
    detectedAt: text("detected_at"),
    problemResolvedAt: text("problem_resolved_at"),
    doneAt: text("done_at"),
    statusChangedAt: text("status_changed_at"),
    resolvedAutomatically: integer("resolved_automatically", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    // System level at dismissal, used by the return rule.
    dismissedOpportunity: text("dismissed_opportunity", {
      enum: OPPORTUNITY_LEVELS,
    }),
    returnReason: text("return_reason", { enum: ACTION_RETURN_REASONS }),
    // A re-check in flight (status set) or its last result. recheckId is the
    // job's subject id; settled results keep it.
    recheckId: text("recheck_id"),
    recheckStatus: text("recheck_status", { enum: RECHECK_STATUSES }),
    recheckStartedAt: text("recheck_started_at"),
    recheckOutcome: text("recheck_outcome", { enum: RECHECK_OUTCOMES }),
    recheckMessage: text("recheck_message"),
    recheckedAt: text("rechecked_at"),
    // Outreach draft; never sent. At most 10,000 characters, checked on write.
    draftMarkdown: text("draft_markdown"),
    draftUpdatedAt: text("draft_updated_at"),
    // Guard for atomic status changes. No FK: one to growth_action_events would form a cycle.
    lastEventId: text("last_event_id").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("growth_actions_project_dedupe_idx").on(
      t.projectId,
      t.dedupeKey,
    ),
    index("growth_actions_project_status_score_idx").on(
      t.projectId,
      t.status,
      t.score,
    ),
    index("growth_actions_content_item_idx").on(t.contentItemId),
  ],
);

// Pinned, rejected, accepted, merged and edited topics are never changed by a
// refresh.
export const contentTopics = sqliteTable(
  "content_topics",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    origin: text("origin", { enum: CONTENT_TOPIC_ORIGINS }).notNull(),
    intent: text("intent"),
    status: text("status", { enum: CONTENT_TOPIC_STATUSES })
      .notNull()
      .default("active"),
    // No FK: the Every App move and the Postgres copy do not guarantee that a
    // merge target is inserted first. Topics go only with their project.
    mergedIntoTopicId: text("merged_into_topic_id"),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    editedByUser: integer("edited_by_user", { mode: "boolean" })
      .notNull()
      .default(false),
    recommendation: text("recommendation", {
      enum: TOPIC_RECOMMENDATIONS,
    }).notNull(),
    reasonKey: text("reason_key", { enum: TOPIC_REASON_KEYS }).notNull(),
    targetUrl: text("target_url"),
    targetUrlKey: text("target_url_key"),
    score: integer("score").notNull(),
    // 0 to 1; null means missing, never shown as 0.
    factorDemand: real("factor_demand"),
    factorDifficulty: real("factor_difficulty"),
    factorCompetitorGap: real("factor_competitor_gap"),
    factorFit: real("factor_fit"),
    factorAiVisibility: real("factor_ai_visibility"),
    factorConfidence: real("factor_confidence"),
    actionId: text("action_id").references(() => growthActions.id, {
      onDelete: "set null",
    }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("content_topics_action_idx").on(t.actionId),
    index("content_topics_project_status_score_idx").on(
      t.projectId,
      t.status,
      t.score,
    ),
  ],
);

export const growthActionSources = sqliteTable(
  "growth_action_sources",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ACTION_SOURCE_KINDS }).notNull(),
    state: text("state", { enum: ACTION_SOURCE_STATES }).notNull(),
    sourceKey: text("source_key").notNull(),
    // Snapshot of the finding's label.
    label: text("label").notNull(),
    contentRecommendationId: text("content_recommendation_id").references(
      () => contentRecommendations.id,
      { onDelete: "set null" },
    ),
    schemaRecommendationId: text("schema_recommendation_id").references(
      () => schemaRecommendations.id,
      { onDelete: "set null" },
    ),
    // Latest audit that showed the issue.
    auditId: text("audit_id").references(() => audits.id, {
      onDelete: "set null",
    }),
    issueType: text("issue_type"),
    citedPageId: text("cited_page_id").references(() => citedPages.id, {
      onDelete: "set null",
    }),
    // For an audit source: completed_at of the newest audit evaluated for it.
    lastSeenAt: text("last_seen_at").notNull(),
    // Set for a topic source (`topic:<id>`).
    topicId: text("topic_id").references(() => contentTopics.id, {
      onDelete: "set null",
    }),
    // Set for a brand statement source.
    brandStatementId: text("brand_statement_id").references(
      () => brandAnalysisStatements.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [
    uniqueIndex("growth_action_sources_project_key_idx").on(
      t.projectId,
      t.sourceKey,
    ),
    index("growth_action_sources_action_idx").on(t.actionId),
    index("growth_action_sources_content_rec_idx").on(
      t.contentRecommendationId,
    ),
    index("growth_action_sources_schema_rec_idx").on(t.schemaRecommendationId),
    index("growth_action_sources_audit_idx").on(t.auditId),
    index("growth_action_sources_cited_page_idx").on(t.citedPageId),
    index("growth_action_sources_topic_idx").on(t.topicId),
    index("growth_action_sources_brand_statement_idx").on(t.brandStatementId),
  ],
);

export const growthActionTargets = sqliteTable(
  "growth_action_targets",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ACTION_TARGET_KINDS }).notNull(),
    targetKey: text("target_key").notNull(),
    // Snapshot, so the target still reads after deletion.
    label: text("label").notNull(),
    // A prompt target with a null prompt_id is "removed".
    promptId: text("prompt_id").references(() => aiPrompts.id, {
      onDelete: "set null",
    }),
    url: text("url"),
    keyword: text("keyword"),
    // A person added it, so a finding's own targets do not replace it.
    addedByUser: integer("added_by_user", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (t) => [
    uniqueIndex("growth_action_targets_action_key_idx").on(
      t.actionId,
      t.targetKey,
    ),
    index("growth_action_targets_prompt_idx").on(t.promptId),
  ],
);

export const growthActionEvidence = sqliteTable(
  "growth_action_evidence",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    evidenceKey: text("evidence_key").notNull(),
    // Display order.
    position: integer("position").notNull(),
    kind: text("kind", { enum: ACTION_EVIDENCE_KINDS }).notNull(),
    label: text("label").notNull(),
    valueText: text("value_text"),
    provenance: text("provenance", { enum: ACTION_PROVENANCES }).notNull(),
    // Start of the period.
    fromDate: text("from_date"),
    observedAt: text("observed_at").notNull(),
    sampleSize: integer("sample_size"),
    // Display list.
    engines: text("engines"),
    // Rendered only through the safe-link component.
    href: text("href"),
    sourceId: text("source_id").references(() => growthActionSources.id, {
      onDelete: "set null",
    }),
    observationId: text("observation_id").references(() => aiObservations.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("growth_action_evidence_action_key_idx").on(
      t.actionId,
      t.evidenceKey,
    ),
    index("growth_action_evidence_source_idx").on(t.sourceId),
    index("growth_action_evidence_observation_idx").on(t.observationId),
  ],
);

// Append-only status history; rows go only through the action's cascade.
export const growthActionEvents = sqliteTable(
  "growth_action_events",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    // Null for creation.
    fromStatus: text("from_status", { enum: GROWTH_ACTION_STATUSES }),
    toStatus: text("to_status", { enum: GROWTH_ACTION_STATUSES }).notNull(),
    actorKind: text("actor_kind", { enum: ACTION_ACTOR_KINDS }).notNull(),
    // A user id without a FK; set to the deleted-user marker on account deletion.
    actorUserId: text("actor_user_id"),
    // Display-only, for example the MCP client label.
    actorLabel: text("actor_label"),
    reason: text("reason", { enum: ACTION_EVENT_REASONS }).notNull(),
    note: text("note"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("growth_action_events_action_created_idx").on(
      t.actionId,
      t.createdAt,
    ),
  ],
);

// One baseline per completion of an action; a reopen does not delete it.
export const growthActionBaselines = sqliteTable(
  "growth_action_baselines",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    // Completion day.
    doneAt: text("done_at").notNull(),
    // Set once the completion day is at least 3 days old and Search Console values are final.
    searchFinalizedAt: text("search_finalized_at"),
    // Set when the action is completed again.
    supersededAt: text("superseded_at"),
  },
  (t) => [
    index("growth_action_baselines_action_done_idx").on(t.actionId, t.doneAt),
  ],
);

// One row per baseline, checkpoint, metric and target.
export const growthActionMeasurements = sqliteTable(
  "growth_action_measurements",
  {
    id: text("id").primaryKey(),
    baselineId: text("baseline_id")
      .notNull()
      .references(() => growthActionBaselines.id, { onDelete: "cascade" }),
    targetId: text("target_id").references(() => growthActionTargets.id, {
      onDelete: "set null",
    }),
    // Snapshots, so the row still reads after the target is deleted.
    targetKey: text("target_key").notNull(),
    targetLabel: text("target_label").notNull(),
    // 2, 4 or 8.
    weeks: integer("weeks").notNull(),
    metric: text("metric", { enum: IMPACT_METRICS }).notNull(),
    // UTC dates; both sides are weeks times 7 days.
    beforeFrom: text("before_from").notNull(),
    beforeTo: text("before_to").notNull(),
    afterFrom: text("after_from").notNull(),
    afterTo: text("after_to").notNull(),
    // Null means missing, never shown as 0.
    beforeValue: real("before_value"),
    beforeSample: integer("before_sample"),
    afterValue: real("after_value"),
    afterSample: integer("after_sample"),
    status: text("status", { enum: MEASUREMENT_STATUSES }).notNull(),
    reason: text("reason", { enum: MEASUREMENT_REASONS }),
    // Window end plus 1 day for prompts and keywords, plus 4 days for Search Console.
    dueAt: text("due_at").notNull(),
    measuredAt: text("measured_at"),
  },
  (t) => [
    uniqueIndex("growth_action_measurements_baseline_key_idx").on(
      t.baselineId,
      t.weeks,
      t.metric,
      t.targetKey,
    ),
    index("growth_action_measurements_status_due_idx").on(t.status, t.dueAt),
    index("growth_action_measurements_target_idx").on(t.targetId),
  ],
);
