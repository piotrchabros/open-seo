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
import { ERROR_CODES } from "@/shared/error-codes";
import {
  CONTENT_TOPIC_ORIGINS,
  CONTENT_TOPIC_STATUSES,
  KEYWORD_SET_ASIDE_REASONS,
  KEYWORD_SOURCES,
  TOPIC_BUILD_PARTIAL_REASONS,
  TOPIC_BUILD_STATUSES,
  TOPIC_GROUPING_MODES,
  TOPIC_KEYWORD_PLACEMENTS,
  TOPIC_REASON_KEYS,
  TOPIC_RECOMMENDATIONS,
} from "@/types/schemas/contentPlan";
import { projects } from "./app.schema";
import { growthActions } from "./growth-actions.schema";

// Content plan: a build collects keywords and groups them into topics. Volume,
// difficulty and intent are not stored here; they are joined from
// keyword_metrics by project, keyword and market.
export const contentTopicBuilds = sqliteTable(
  "content_topic_builds",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: TOPIC_BUILD_STATUSES }).notNull(),
    instanceId: text("instance_id"),
    groupingMode: text("grouping_mode", {
      enum: TOPIC_GROUPING_MODES,
    }).notNull(),
    // The project's market, copied at start.
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    searchFrom: text("search_from"),
    searchTo: text("search_to"),
    keywordCount: integer("keyword_count"),
    estimatedCostUsd: real("estimated_cost_usd").notNull(),
    // The server's estimate at start, which the user confirmed.
    capUsd: real("cap_usd").notNull(),
    actualCostUsd: real("actual_cost_usd").notNull().default(0),
    partialReason: text("partial_reason", {
      enum: TOPIC_BUILD_PARTIAL_REASONS,
    }),
    error: text("error", { enum: ERROR_CODES }),
    // A user id without a FK; set to the deleted-user marker on account deletion.
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
  },
  (t) => [
    uniqueIndex("content_topic_builds_one_active_idx")
      .on(t.projectId)
      .where(sql`${t.status} IN ('queued', 'running')`),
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

export const contentTopicKeywords = sqliteTable(
  "content_topic_keywords",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Normalized with normalizeKeyword.
    keyword: text("keyword").notNull(),
    // Null means the keyword is set aside.
    topicId: text("topic_id").references(() => contentTopics.id, {
      onDelete: "set null",
    }),
    isMain: integer("is_main", { mode: "boolean" }).notNull().default(false),
    // "user" is never moved by a refresh.
    placement: text("placement", { enum: TOPIC_KEYWORD_PLACEMENTS }).notNull(),
    setAsideReason: text("set_aside_reason", {
      enum: KEYWORD_SET_ASIDE_REASONS,
    }),
    searchClicks: integer("search_clicks"),
    searchImpressions: integer("search_impressions"),
    searchPosition: real("search_position"),
    searchFrom: text("search_from"),
    searchTo: text("search_to"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("content_topic_keywords_project_keyword_idx").on(
      t.projectId,
      t.keyword,
    ),
    index("content_topic_keywords_topic_idx").on(t.topicId),
  ],
);

// Where each keyword came from; every keyword has at least one row.
export const contentKeywordSources = sqliteTable(
  "content_keyword_sources",
  {
    keywordId: text("keyword_id")
      .notNull()
      .references(() => contentTopicKeywords.id, { onDelete: "cascade" }),
    source: text("source", { enum: KEYWORD_SOURCES }).notNull(),
    // Competitor domain, otherwise empty.
    detail: text("detail").notNull().default(""),
    position: real("position"),
    collectedAt: text("collected_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.keywordId, t.source, t.detail] })],
);

// Own pages that rank for a keyword, replaced on each Search Console refresh.
export const contentKeywordPages = sqliteTable(
  "content_keyword_pages",
  {
    keywordId: text("keyword_id")
      .notNull()
      .references(() => contentTopicKeywords.id, { onDelete: "cascade" }),
    urlKey: text("url_key").notNull(),
    url: text("url").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    position: real("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.keywordId, t.urlKey] })],
);

// Log of competitor keyword fetches, so an empty result still counts as fetched.
export const contentKeywordFetches = sqliteTable(
  "content_keyword_fetches",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    competitorDomain: text("competitor_domain").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    rowCount: integer("row_count").notNull(),
  },
  (t) => [
    // Named because the generated name is over Postgres's 63-character limit.
    primaryKey({
      name: "content_keyword_fetches_pk",
      columns: [
        t.projectId,
        t.competitorDomain,
        t.locationCode,
        t.languageCode,
      ],
    }),
  ],
);
