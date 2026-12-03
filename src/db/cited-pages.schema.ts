import {
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  CITED_PAGE_CHECK_STATUSES,
  CITED_PAGE_CLASS_SOURCES,
  CITED_PAGE_CLASSES,
} from "@/types/schemas/growthActions";
import { projects } from "./app.schema";

// Pages that AI answers cite, with a class and a brand check. Citation counts
// are not stored: they are read live from ai_sources.
export const citedPages = sqliteTable(
  "cited_pages",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Normalized by actionUrlKey.
    urlKey: text("url_key").notNull(),
    url: text("url").notNull(),
    domain: text("domain").notNull(),
    title: text("title"),
    class: text("class", { enum: CITED_PAGE_CLASSES }).notNull(),
    // A user's class is never overwritten by a rule.
    classSource: text("class_source", {
      enum: CITED_PAGE_CLASS_SOURCES,
    }).notNull(),
    // The classification rule that matched.
    ruleKey: text("rule_key"),
    checkStatus: text("check_status", { enum: CITED_PAGE_CHECK_STATUSES })
      .notNull()
      .default("unchecked"),
    // Null until checked.
    brandPresent: integer("brand_present", { mode: "boolean" }),
    checkError: text("check_error"),
    checkedAt: text("checked_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("cited_pages_project_url_key_idx").on(t.projectId, t.urlKey),
  ],
);

// Competitors named on a checked page; replaced on each check.
export const citedPageCompetitors = sqliteTable(
  "cited_page_competitors",
  {
    citedPageId: text("cited_page_id")
      .notNull()
      .references(() => citedPages.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.citedPageId, t.domain] })],
);
