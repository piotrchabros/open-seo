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
  PLAN_PLACED_BY,
  KEYWORD_SET_ASIDE_REASONS,
  KEYWORD_SOURCES,
  TOPIC_BUILD_PARTIAL_REASONS,
  TOPIC_BUILD_STATUSES,
  TOPIC_GROUPING_MODES,
  TOPIC_KEYWORD_PLACEMENTS,
} from "@/types/schemas/contentPlan";
import { projects } from "./app.schema";
import { contentTopics } from "./growth-actions.schema";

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

// A topic accepted into the plan. The plan status is derived from the action
// and the content item, not stored.
export const contentPlanItems = sqliteTable(
  "content_plan_items",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    topicId: text("topic_id")
      .notNull()
      .references(() => contentTopics.id, { onDelete: "cascade" }),
    // A user id without a FK; set to null on account deletion.
    authorUserId: text("author_user_id"),
    // YYYY-MM-DD.
    dueDate: text("due_date").notNull(),
    // "user" items stay when the calendar is refilled.
    placedBy: text("placed_by", { enum: PLAN_PLACED_BY }).notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("content_plan_items_topic_idx").on(t.topicId),
    index("content_plan_items_project_due_idx").on(t.projectId, t.dueDate),
  ],
);
