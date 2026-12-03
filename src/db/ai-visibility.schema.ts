import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { projects } from "./app.schema";

// One tracker per project. Brand name, domain and competitors come from the
// project and its competitors when each answer is matched.
export const aiTrackers = sqliteTable(
  "ai_trackers",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    chatgpt: integer("chatgpt", { mode: "boolean" }).notNull().default(true),
    gemini: integer("gemini", { mode: "boolean" }).notNull().default(false),
    claude: integer("claude", { mode: "boolean" }).notNull().default(false),
    perplexity: integer("perplexity", { mode: "boolean" })
      .notNull()
      .default(false),
    googleAiOverview: integer("google_ai_overview", { mode: "boolean" })
      .notNull()
      .default(false),
    googleAiMode: integer("google_ai_mode", { mode: "boolean" })
      .notNull()
      .default(false),
    locationCode: integer("location_code").notNull().default(2840),
    languageCode: text("language_code").notNull().default("en"),
    scheduleInterval: text("schedule_interval", {
      enum: ["daily", "weekly", "monthly"],
    })
      .notNull()
      .default("weekly"),
    nextCheckAt: text("next_check_at"),
    lastSkipReason: text("last_skip_reason"),
    createdAt: text("created_at").notNull(),
    trackAds: integer("track_ads", { mode: "boolean" })
      .notNull()
      .default(false),
    assessMentions: integer("assess_mentions", { mode: "boolean" })
      .notNull()
      .default(true),
  },
  (t) => [
    uniqueIndex("ai_trackers_project_idx").on(t.projectId),
    index("ai_trackers_due_idx").on(t.enabled, t.nextCheckAt),
  ],
);

// Prompt text never changes: an edit archives the prompt and adds a new one,
// so stored answers always belong to the exact text they were collected for.
export const aiPrompts = sqliteTable(
  "ai_prompts",
  {
    id: text("id").primaryKey(),
    trackerId: text("tracker_id")
      .notNull()
      .references(() => aiTrackers.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    text: text("text").notNull(),
    paused: integer("paused", { mode: "boolean" }).notNull().default(false),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("ai_prompts_tracker_idx").on(t.trackerId)],
);

// A partial unique index allows one queued or running check per tracker, like
// rank_check_runs. A failed INSERT is the "already running" signal.
export const aiRuns = sqliteTable(
  "ai_runs",
  {
    id: text("id").primaryKey(),
    trackerId: text("tracker_id")
      .notNull()
      .references(() => aiTrackers.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    trigger: text("trigger", {
      enum: ["baseline", "scheduled", "manual"],
    }).notNull(),
    status: text("status", {
      enum: ["queued", "running", "completed", "partial", "failed"],
    })
      .notNull()
      .default("queued"),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
  },
  (t) => [
    index("ai_runs_project_created_idx").on(t.projectId, t.createdAt),
    uniqueIndex("ai_runs_one_active_idx")
      .on(t.trackerId)
      .where(sql`${t.status} IN ('queued', 'running')`),
  ],
);

// One answer per prompt and engine in a run. Rows are created pending when the
// run starts, so the run's size is its row count.
export const aiObservations = sqliteTable(
  "ai_observations",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    promptId: text("prompt_id")
      .notNull()
      .references(() => aiPrompts.id, { onDelete: "cascade" }),
    engine: text("engine", {
      enum: [
        "chatgpt",
        "gemini",
        "google_ai_overview",
        "google_ai_mode",
        "claude",
        "perplexity",
      ],
    }).notNull(),
    // Whether the prompt names the project's own brand when the run started.
    branded: integer("branded", { mode: "boolean" }).notNull(),
    status: text("status", { enum: ["pending", "completed", "failed"] })
      .notNull()
      .default("pending"),
    collectedAt: text("collected_at"),
    // Null on a completed row means the engine gave no answer.
    answerMarkdown: text("answer_markdown"),
    error: text("error"),
    // NULL = ads not collected for this answer, false = collected and none found, true = found.
    adsCollected: integer("ads_collected", { mode: "boolean" }),
  },
  (t) => [
    uniqueIndex("ai_observations_run_prompt_engine_idx").on(
      t.runId,
      t.promptId,
      t.engine,
    ),
    index("ai_observations_prompt_idx").on(t.promptId),
  ],
);

// Pages an answer cites, in the engine's order.
export const aiSources = sqliteTable(
  "ai_sources",
  {
    id: text("id").primaryKey(),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    domain: text("domain").notNull(),
    title: text("title"),
    position: integer("position").notNull(),
  },
  (t) => [index("ai_sources_observation_idx").on(t.observationId)],
);

// Each brand's result in one answer. Name and domain are copied from the
// project when the answer is matched, so later edits never rewrite history.
export const aiMatches = sqliteTable(
  "ai_matches",
  {
    id: text("id").primaryKey(),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain").notNull(),
    own: integer("own", { mode: "boolean" }).notNull(),
    mentioned: integer("mentioned", { mode: "boolean" }).notNull(),
    cited: integer("cited", { mode: "boolean" }).notNull(),
    // Character offset of the first mention in the answer's plain text.
    firstMention: integer("first_mention"),
  },
  (t) => [
    uniqueIndex("ai_matches_observation_domain_idx").on(
      t.observationId,
      t.domain,
    ),
  ],
);

// Sentiment and citation quality of one brand's result, filled in after the
// answer is matched. A missing row means not assessed.
export const aiMatchAssessments = sqliteTable("ai_match_assessments", {
  matchId: text("match_id")
    .primaryKey()
    .references(() => aiMatches.id, { onDelete: "cascade" }),
  sentiment: text("sentiment", {
    enum: ["positive", "neutral", "negative"],
  }).notNull(),
  citationQuality: text("citation_quality", {
    enum: ["primary", "supporting", "passing", "none"],
  }).notNull(),
  model: text("model").notNull(),
  assessedAt: text("assessed_at").notNull(),
});

// Priority, health, fit and funnel stage of one prompt. A missing or stale row
// (classifiedAt before the prompt's createdAt) means the prompt awaits rating.
// The priority_source and funnel_source columns are legacy: the person's own
// values live in ai_prompt_overrides and these columns always hold "ai".
export const aiPromptClassifications = sqliteTable(
  "ai_prompt_classifications",
  {
    promptId: text("prompt_id")
      .primaryKey()
      .references(() => aiPrompts.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull(),
    prioritySource: text("priority_source", { enum: ["ai", "user"] }).notNull(),
    health: text("health", { enum: ["healthy", "average", "weak"] }).notNull(),
    healthFactor: text("health_factor", {
      enum: [
        "too_generic",
        "branded",
        "low_intent",
        "ambiguous",
        "off_profile",
      ],
    }),
    fit: text("fit", { enum: ["fits", "partial", "off_profile"] }).notNull(),
    funnelStage: text("funnel_stage", {
      enum: ["awareness", "consideration", "comparison", "decision"],
    }).notNull(),
    funnelSource: text("funnel_source", { enum: ["ai", "user"] }).notNull(),
    model: text("model"),
    classifiedAt: text("classified_at").notNull(),
  },
);

// The person's own priority and/or funnel stage for a prompt, rated or not.
// Read over the AI rating; a null field falls back to the AI value.
export const aiPromptOverrides = sqliteTable("ai_prompt_overrides", {
  promptId: text("prompt_id")
    .primaryKey()
    .references(() => aiPrompts.id, { onDelete: "cascade" }),
  priority: integer("priority"),
  funnelStage: text("funnel_stage", {
    enum: ["awareness", "consideration", "comparison", "decision"],
  }),
  updatedAt: text("updated_at").notNull(),
});

// Sponsored items an engine showed next to an answer (Story 9).
export const aiSponsoredPlacements = sqliteTable(
  "ai_sponsored_placements",
  {
    id: text("id").primaryKey(),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
    advertiserDomain: text("advertiser_domain").notNull(), // normalized registrable domain
    advertiserName: text("advertiser_name"),
    title: text("title"),
    url: text("url"),
    kind: text("kind", {
      enum: ["text_ad", "shopping", "sponsored_answer"],
    }).notNull(),
    position: integer("position").notNull(),
  },
  (t) => [index("ai_sponsored_placements_observation_idx").on(t.observationId)],
);

// Searches an engine ran to write an answer. No rows means "not collected".
export const aiFanOutQueries = sqliteTable(
  "ai_fan_out_queries",
  {
    id: text("id").primaryKey(),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    queryKey: text("query_key").notNull(), // normalizeKeyword(query)
    position: integer("position").notNull(), // from 1
  },
  (t) => [
    uniqueIndex("ai_fan_out_queries_observation_key_idx").on(
      t.observationId,
      t.queryKey,
    ),
    index("ai_fan_out_queries_key_idx").on(t.queryKey),
  ],
);

// Per-project cache of provider metrics for a cited source domain (Story 8).
// Null monthly_visits / domain_rating mean the provider had no data.
export const aiSourceDomainMetrics = sqliteTable(
  "ai_source_domain_metrics",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(), // source hostname as stored in ai_sources.domain
    monthlyVisits: integer("monthly_visits"), // rounded organic ETV
    domainRating: integer("domain_rating"), // DataForSEO rank, 0-100
    fetchedAt: text("fetched_at").notNull(),
    // Set when fetchedAt is fresh but this metric still needs loading; null = both loaded.
    pendingMetric: text("pending_metric", {
      enum: ["domain_rating", "monthly_visits"],
    }),
  },
  (t) => [
    uniqueIndex("ai_source_domain_metrics_project_domain_idx").on(
      t.projectId,
      t.domain,
    ),
  ],
);
