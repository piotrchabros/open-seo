import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projects } from "./app.schema";

// One row per GrowthJobWorkflow instance that may still be running
// (id = instance id = subjectId). Removed when the run ends; account deletion
// terminates every listed instance.
export const growthJobs = sqliteTable(
  "growth_jobs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // GrowthJobParams["kind"]
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("growth_jobs_project_idx").on(t.projectId, t.kind)],
);
