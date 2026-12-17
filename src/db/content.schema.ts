import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { CONTENT_STYLE_KEYS } from "@/shared/content-styles";
import { ERROR_CODES } from "@/shared/error-codes";
import {
  CONTENT_GENERATION_STATUSES,
  CONTENT_INDEX_STATES,
  CONTENT_ITEM_ORIGINS,
  CONTENT_ITEM_STATUSES,
  CONTENT_REVISION_STATUSES,
  CONTENT_SCORES,
  CONTENT_RECOMMENDATION_SOURCES,
  CONTENT_RECOMMENDATION_STATUSES,
  CONTENT_RECOMMENDATION_TYPES,
  CONTENT_VERSION_KINDS,
} from "@/types/schemas/content";
import { READINESS_CHECKS } from "@/types/schemas/readiness";
import { aiPrompts } from "./ai-visibility.schema";
import { projects } from "./app.schema";
import { knowledgeDocuments } from "./knowledge.schema";

// Content studio: an item is one article from brief to tracked publication.
// Versions keep every body (brief, generated, edited, imported source);
// sources are the knowledge excerpts a generation used; changes explain an
// optimize rewrite. Recommendations are the project's next content actions.
export const contentItems = sqliteTable(
  "content_items",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    promptId: text("prompt_id").references(() => aiPrompts.id, {
      onDelete: "set null",
    }),
    // A prompt proposed for a title item, until accepted.
    proposedPrompt: text("proposed_prompt"),
    // The item this optimize revision rewrites.
    revisesItemId: text("revises_item_id").references(
      (): AnySQLiteColumn => contentItems.id,
      { onDelete: "set null" },
    ),
    origin: text("origin", { enum: CONTENT_ITEM_ORIGINS }).notNull(),
    title: text("title").notNull(),
    style: text("style", { enum: CONTENT_STYLE_KEYS })
      .notNull()
      .default("expert_guide"),
    status: text("status", { enum: CONTENT_ITEM_STATUSES })
      .notNull()
      .default("brief"),
    generationStatus: text("generation_status", {
      enum: CONTENT_GENERATION_STATUSES,
    }),
    // Why the last generation failed, as an ErrorCode; null otherwise.
    generationError: text("generation_error", {
      enum: ERROR_CODES,
    }),
    // The GrowthJobWorkflow instance of the current generation, so a dead one can be taken over.
    generationId: text("generation_id"),
    // A user id without a FK: the item outlives the account and is
    // anonymized on deletion.
    authorId: text("author_id").notNull(),
    publicationUrl: text("publication_url"),
    publishedAt: text("published_at"),
    indexState: text("index_state", { enum: CONTENT_INDEX_STATES }),
    indexCheckedAt: text("index_checked_at"),
    // The content plan topic. No FK: content_topics.action_id → growth_actions.content_item_id → content_items
    // would close a cycle, and the Every App move and the D1-to-Postgres copy need an acyclic graph. Checked in code.
    topicId: text("topic_id"),
    // Stored normalized (NUL removed, whitespace collapsed, trimmed, lower-cased in JS)
    // so "same keyphrase" is plain equality in both dialects.
    focusKeyphrase: text("focus_keyphrase"),
    // Null means "use the title".
    seoTitle: text("seo_title"),
    metaDescription: text("meta_description"),
    // Null means "derived from the title".
    slug: text("slug"),
    // Cornerstone content: the site's most important articles, checked with stricter rules.
    cornerstone: integer("cornerstone", { mode: "boolean" })
      .notNull()
      .default(false),
    // Asks search engines not to index the published page.
    noindex: integer("noindex", { mode: "boolean" }).notNull().default(false),
    // Null means "the page's own URL".
    canonicalUrl: text("canonical_url"),
    seoScore: text("seo_score", { enum: CONTENT_SCORES }),
    readabilityScore: text("readability_score", { enum: CONTENT_SCORES }),
    // The version the scores belong to. No FK, to avoid a cycle with content_versions.
    scoredVersionId: text("scored_version_id"),
    // The last generation revision round; null when none ran.
    revisionStatus: text("revision_status", {
      enum: CONTENT_REVISION_STATUSES,
    }),
    revisionRedBefore: integer("revision_red_before"),
    revisionRedAfter: integer("revision_red_after"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("content_items_project_updated_idx").on(t.projectId, t.updatedAt),
    index("content_items_prompt_idx").on(t.promptId),
    index("content_items_project_topic_idx").on(t.projectId, t.topicId),
    index("content_items_project_keyphrase_idx").on(
      t.projectId,
      t.focusKeyphrase,
    ),
  ],
);

// Up to 5 synonyms of an item's focus keyphrase, replaced as a whole.
export const contentItemSynonyms = sqliteTable(
  "content_item_synonyms",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => contentItems.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    phrase: text("phrase").notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.position] })],
);

export const contentVersions = sqliteTable(
  "content_versions",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => contentItems.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CONTENT_VERSION_KINDS }).notNull(),
    bodyMarkdown: text("body_markdown").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("content_versions_item_created_idx").on(t.itemId, t.createdAt)],
);

export const contentItemSources = sqliteTable(
  "content_item_sources",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => contentItems.id, { onDelete: "cascade" }),
    documentId: text("document_id").references(() => knowledgeDocuments.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    excerpt: text("excerpt").notNull(),
  },
  (t) => [
    index("content_item_sources_item_idx").on(t.itemId),
    index("content_item_sources_document_idx").on(t.documentId),
  ],
);

export const contentVersionChanges = sqliteTable(
  "content_version_changes",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => contentVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    check: text("check", { enum: READINESS_CHECKS }),
    summary: text("summary").notNull(),
    beforeText: text("before_text"),
    afterText: text("after_text"),
  },
  (t) => [
    index("content_version_changes_version_idx").on(t.versionId, t.position),
  ],
);

export const contentRecommendations = sqliteTable(
  "content_recommendations",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    type: text("type", { enum: CONTENT_RECOMMENDATION_TYPES }).notNull(),
    promptId: text("prompt_id").references(() => aiPrompts.id, {
      onDelete: "set null",
    }),
    contentItemId: text("content_item_id").references(() => contentItems.id, {
      onDelete: "cascade",
    }),
    url: text("url"),
    reasonKey: text("reason_key").notNull(),
    priority: integer("priority").notNull(),
    source: text("source", { enum: CONTENT_RECOMMENDATION_SOURCES }).notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status", { enum: CONTENT_RECOMMENDATION_STATUSES })
      .notNull()
      .default("open"),
    // True when a person dismissed or completed the row; a refresh keeps it closed.
    closedByUser: integer("closed_by_user", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("content_recommendations_project_dedupe_idx").on(
      t.projectId,
      t.dedupeKey,
    ),
    index("content_recommendations_project_status_idx").on(
      t.projectId,
      t.status,
      t.priority,
    ),
    index("content_recommendations_item_idx").on(t.contentItemId),
    index("content_recommendations_prompt_idx").on(t.promptId),
  ],
);
