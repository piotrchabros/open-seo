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
import { TOPIC_BUILD_PARTIAL_REASONS } from "@/types/schemas/contentPlan";
import { OPPORTUNITY_LEVELS } from "@/types/schemas/growthActions";
import {
  ANALYSIS_INPUT_STATUSES,
  ANALYSIS_OUTCOMES,
  ANALYSIS_SKIP_REASONS,
  ANALYSIS_SOURCES,
  ANALYSIS_STATUSES,
  ANALYSIS_TEXT_SOURCES,
  ANALYSIS_TRIGGERS,
} from "@/types/schemas/growthAnalysis";
import { projects } from "./app.schema";
import { growthActions } from "./growth-actions.schema";

// Growth analysis: one row per run, including skipped scheduled runs. A run
// reads the project's data, proposes actions and ranks them. All USD values are
// raw provider cost.
export const growthAnalyses = sqliteTable(
  "growth_analyses",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ANALYSIS_TRIGGERS }).notNull(),
    status: text("status", { enum: ANALYSIS_STATUSES }).notNull(),
    // A resume puts a new workflow instance on the same row.
    instanceId: text("instance_id"),
    // A user id without a FK; set to the deleted-user marker on account
    // deletion. Null for scheduled runs.
    createdByUserId: text("created_by_user_id"),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    // The maximum, not an expectation.
    estimatedCostUsd: real("estimated_cost_usd").notNull(),
    capUsd: real("cap_usd").notNull(),
    actualCostUsd: real("actual_cost_usd").notNull().default(0),
    summary: text("summary"),
    summarySource: text("summary_source", { enum: ANALYSIS_TEXT_SOURCES }),
    // An analysis never writes "credits": it becomes interrupted instead.
    partialReason: text("partial_reason", {
      enum: TOPIC_BUILD_PARTIAL_REASONS,
    }),
    skipReason: text("skip_reason", { enum: ANALYSIS_SKIP_REASONS }),
    error: text("error", { enum: ERROR_CODES }),
    // Drives the Actions indicator for scheduled runs and skips.
    viewedAt: text("viewed_at"),
  },
  (t) => [
    index("growth_analyses_project_created_idx").on(t.projectId, t.createdAt),
    uniqueIndex("growth_analyses_one_active_idx")
      .on(t.projectId)
      .where(sql`${t.status} IN ('queued', 'running')`),
  ],
);

// Which data each run used.
export const growthAnalysisInputs = sqliteTable(
  "growth_analysis_inputs",
  {
    analysisId: text("analysis_id")
      .notNull()
      .references(() => growthAnalyses.id, { onDelete: "cascade" }),
    source: text("source", { enum: ANALYSIS_SOURCES }).notNull(),
    status: text("status", { enum: ANALYSIS_INPUT_STATUSES }).notNull(),
    rowCount: integer("row_count"),
    fromDate: text("from_date"),
    toDate: text("to_date"),
  },
  (t) => [primaryKey({ columns: [t.analysisId, t.source] })],
);

// The ranked actions of one run. Title, score and opportunity are snapshots.
export const growthAnalysisActions = sqliteTable(
  "growth_analysis_actions",
  {
    analysisId: text("analysis_id")
      .notNull()
      .references(() => growthAnalyses.id, { onDelete: "cascade" }),
    actionId: text("action_id")
      .notNull()
      .references(() => growthActions.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    // 1 to 3 for the top steps, otherwise null.
    topStep: integer("top_step"),
    outcome: text("outcome", { enum: ANALYSIS_OUTCOMES }).notNull(),
    title: text("title").notNull(),
    score: integer("score").notNull(),
    opportunity: text("opportunity", { enum: OPPORTUNITY_LEVELS }).notNull(),
    textSource: text("text_source", { enum: ANALYSIS_TEXT_SOURCES }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.analysisId, t.actionId] })],
);
