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
  READINESS_AUDIT_STATUSES,
  READINESS_CHECKS,
  READINESS_OUTCOMES,
  READINESS_RESULT_STATUSES,
} from "@/types/schemas/readiness";
import { projects } from "./app.schema";

// AI readiness audits: one audit checks up to 25 URLs, one result row per URL,
// one check row per (result, check).
export const readinessAudits = sqliteTable(
  "readiness_audits",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: READINESS_AUDIT_STATUSES })
      .notNull()
      .default("queued"),
    urlCount: integer("url_count").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
    durationMs: integer("duration_ms"),
  },
  (t) => [
    index("readiness_audits_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

export const readinessResults = sqliteTable(
  "readiness_results",
  {
    id: text("id").primaryKey(),
    auditId: text("audit_id")
      .notNull()
      .references(() => readinessAudits.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    status: text("status", { enum: READINESS_RESULT_STATUSES })
      .notNull()
      .default("pending"),
    error: text("error"),
    readingAge: real("reading_age"),
    questionRatio: integer("question_ratio"),
    passed: integer("passed"),
    applicable: integer("applicable"),
  },
  (t) => [uniqueIndex("readiness_results_audit_url_idx").on(t.auditId, t.url)],
);

export const readinessChecks = sqliteTable(
  "readiness_checks",
  {
    resultId: text("result_id")
      .notNull()
      .references(() => readinessResults.id, { onDelete: "cascade" }),
    check: text("check", { enum: READINESS_CHECKS }).notNull(),
    outcome: text("outcome", { enum: READINESS_OUTCOMES }).notNull(),
    detail: text("detail"),
  },
  (t) => [primaryKey({ columns: [t.resultId, t.check] })],
);
