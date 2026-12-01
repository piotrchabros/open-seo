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
import { BRAND_ANALYSIS_RUN_STATUSES } from "@/types/schemas/brandAnalysis";
import { aiObservations } from "./ai-visibility.schema";
import { projects } from "./app.schema";

// Brand analysis: one run compares own and competitor visibility per topic
// over a window of tracked AI answers. A topic row is the gap against the
// leading brand; evidence links it to the answers it was built from.
export const brandAnalysisRuns = sqliteTable(
  "brand_analysis_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: BRAND_ANALYSIS_RUN_STATUSES })
      .notNull()
      .default("queued"),
    windowStart: text("window_start").notNull(),
    windowEnd: text("window_end").notNull(),
    answersAnalysed: integer("answers_analysed"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
    // Why the run failed, as an ErrorCode; null otherwise.
    error: text("error", { enum: ERROR_CODES }),
    // null: not finished, failed, or finished before this was recorded.
    consistencyAudited: integer("consistency_audited", { mode: "boolean" }),
  },
  (t) => [
    index("brand_analysis_runs_project_created_idx").on(
      t.projectId,
      t.createdAt,
    ),
    uniqueIndex("brand_analysis_runs_one_active_idx")
      .on(t.projectId)
      .where(sql`${t.status} IN ('queued', 'running')`),
  ],
);

export const brandAnalysisTopics = sqliteTable(
  "brand_analysis_topics",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => brandAnalysisRuns.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    promptCount: integer("prompt_count").notNull(),
    leaderName: text("leader_name").notNull(),
    leaderDomain: text("leader_domain").notNull(),
    leaderEngines: integer("leader_engines").notNull(),
    enginesTotal: integer("engines_total").notNull(),
    leaderAvgPosition: real("leader_avg_position"),
    gapPct: integer("gap_pct").notNull(),
    whyLeaderWins: text("why_leader_wins"),
    whyWeMiss: text("why_we_miss"),
  },
  (t) => [index("brand_analysis_topics_run_idx").on(t.runId)],
);

export const brandAnalysisEvidence = sqliteTable(
  "brand_analysis_evidence",
  {
    topicId: text("topic_id")
      .notNull()
      .references(() => brandAnalysisTopics.id, { onDelete: "cascade" }),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.observationId] }),
    index("brand_analysis_evidence_observation_idx").on(t.observationId),
  ],
);

export const brandAnalysisStatements = sqliteTable(
  "brand_analysis_statements",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => brandAnalysisRuns.id, { onDelete: "cascade" }),
    observationId: text("observation_id")
      .notNull()
      .references(() => aiObservations.id, { onDelete: "cascade" }),
    statement: text("statement").notNull(),
    conflictsWith: text("conflicts_with").notNull(),
    explanation: text("explanation").notNull(),
  },
  (t) => [
    index("brand_analysis_statements_run_idx").on(t.runId),
    index("brand_analysis_statements_observation_idx").on(t.observationId),
  ],
);
