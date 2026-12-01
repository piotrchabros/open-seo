CREATE TABLE "ai_prompt_overrides" (
	"prompt_id" text PRIMARY KEY NOT NULL,
	"priority" integer,
	"funnel_stage" text,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "growth_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_prompt_overrides" ADD CONSTRAINT "ai_prompt_overrides_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_jobs" ADD CONSTRAINT "growth_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_jobs_project_idx" ON "growth_jobs" USING btree ("project_id","kind");--> statement-breakpoint
INSERT INTO ai_prompt_overrides (prompt_id, priority, funnel_stage, updated_at)
SELECT prompt_id,
  CASE WHEN priority_source = 'user' THEN priority END,
  CASE WHEN funnel_source = 'user' THEN funnel_stage END,
  classified_at
FROM ai_prompt_classifications
WHERE priority_source = 'user' OR funnel_source = 'user';
--> statement-breakpoint
INSERT INTO growth_jobs (id, project_id, kind, created_at)
SELECT id, project_id, 'readinessAudit', created_at
FROM readiness_audits WHERE status IN ('queued', 'running');
--> statement-breakpoint
INSERT INTO growth_jobs (id, project_id, kind, created_at)
SELECT id, project_id, 'schemaCheck', created_at
FROM schema_checks WHERE status IN ('queued', 'running');
