import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  SCHEMA_CHECK_MODES,
  SCHEMA_CHECK_STATUSES,
  SCHEMA_GENERATABLE_TYPES,
  SCHEMA_ISSUE_SEVERITIES,
  SCHEMA_PAGE_STATUSES,
  SCHEMA_REASON_KEYS,
  SCHEMA_RECOMMENDATION_SCOPES,
  SCHEMA_RECOMMENDATION_STAGES,
} from "@/types/schemas/schemaMarkup";
import { projects } from "./app.schema";

// Schema markup checks: one check reads the JSON-LD of one page or up to 50
// pages of a site, one page row per URL with its types and issues.
export const schemaChecks = sqliteTable(
  "schema_checks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: SCHEMA_CHECK_MODES }).notNull(),
    rootUrl: text("root_url").notNull(),
    domain: text("domain").notNull(),
    status: text("status", { enum: SCHEMA_CHECK_STATUSES })
      .notNull()
      .default("queued"),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
  },
  (t) => [
    index("schema_checks_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

export const schemaCheckPages = sqliteTable(
  "schema_check_pages",
  {
    id: text("id").primaryKey(),
    checkId: text("check_id")
      .notNull()
      .references(() => schemaChecks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    status: text("status", { enum: SCHEMA_PAGE_STATUSES }).notNull(),
    error: text("error"),
  },
  (t) => [index("schema_check_pages_check_idx").on(t.checkId)],
);

export const schemaPageTypes = sqliteTable(
  "schema_page_types",
  {
    pageId: text("page_id")
      .notNull()
      .references(() => schemaCheckPages.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
  },
  (t) => [primaryKey({ columns: [t.pageId, t.type] })],
);

// `type` is the schema.org type the issue belongs to, or "JSON-LD" for a
// script that failed to parse.
export const schemaPageIssues = sqliteTable("schema_page_issues", {
  id: text("id").primaryKey(),
  pageId: text("page_id")
    .notNull()
    .references(() => schemaCheckPages.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  property: text("property"),
  severity: text("severity", { enum: SCHEMA_ISSUE_SEVERITIES }).notNull(),
});

// A piece of markup to add, tracked through generate → deploy → recheck until
// a later check finds it (resolved) or the user dismisses it.
export const schemaRecommendations = sqliteTable(
  "schema_recommendations",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    schemaType: text("schema_type", {
      enum: SCHEMA_GENERATABLE_TYPES,
    }).notNull(),
    scope: text("scope", { enum: SCHEMA_RECOMMENDATION_SCOPES }).notNull(),
    // Null for site-wide recommendations.
    pageUrl: text("page_url"),
    stage: text("stage", { enum: SCHEMA_RECOMMENDATION_STAGES })
      .notNull()
      .default("generate"),
    priority: integer("priority").notNull(),
    reasonKey: text("reason_key", { enum: SCHEMA_REASON_KEYS }).notNull(),
    sourceCheckId: text("source_check_id")
      .notNull()
      .references(() => schemaChecks.id, { onDelete: "cascade" }),
    generatedMarkup: text("generated_markup"),
    deployedAt: text("deployed_at"),
    resolvedAt: text("resolved_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("schema_recommendations_project_domain_idx").on(
      t.projectId,
      t.domain,
    ),
    // At most one open recommendation per (domain, type, page), so repeated
    // checks do not stack duplicates. Site-wide rows have a null page_url, so
    // the index maps it to ''. This is coalesce() spelled without a comma:
    // drizzle-kit's SQLite generator splits index expressions on commas.
    uniqueIndex("schema_recommendations_open_idx")
      .on(
        t.projectId,
        t.domain,
        t.schemaType,
        sql`(CASE WHEN ${t.pageUrl} IS NULL THEN '' ELSE ${t.pageUrl} END)`,
      )
      .where(sql`${t.stage} NOT IN ('resolved', 'dismissed')`),
  ],
);
