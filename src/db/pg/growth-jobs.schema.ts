import { index, pgTable, text } from "drizzle-orm/pg-core";
import { projects } from "./app.schema";

// One row per GrowthJobWorkflow instance that may still be running
// (id = instance id = subjectId). Removed when the run ends; account deletion
// terminates every listed instance.
export const growthJobs = pgTable(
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
