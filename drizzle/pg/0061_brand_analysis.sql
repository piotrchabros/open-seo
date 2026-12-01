CREATE TABLE "brand_analysis_evidence" (
	"topic_id" text NOT NULL,
	"observation_id" text NOT NULL,
	CONSTRAINT "brand_analysis_evidence_topic_id_observation_id_pk" PRIMARY KEY("topic_id","observation_id")
);
--> statement-breakpoint
CREATE TABLE "brand_analysis_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"window_start" text NOT NULL,
	"window_end" text NOT NULL,
	"answers_analysed" integer,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
CREATE TABLE "brand_analysis_statements" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"observation_id" text NOT NULL,
	"statement" text NOT NULL,
	"conflicts_with" text NOT NULL,
	"explanation" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_analysis_topics" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"topic" text NOT NULL,
	"prompt_count" integer NOT NULL,
	"leader_name" text NOT NULL,
	"leader_domain" text NOT NULL,
	"leader_engines" integer NOT NULL,
	"engines_total" integer NOT NULL,
	"leader_avg_position" real,
	"gap_pct" integer NOT NULL,
	"why_leader_wins" text,
	"why_we_miss" text
);
--> statement-breakpoint
ALTER TABLE "brand_analysis_evidence" ADD CONSTRAINT "brand_analysis_evidence_topic_id_brand_analysis_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."brand_analysis_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_analysis_evidence" ADD CONSTRAINT "brand_analysis_evidence_observation_id_ai_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."ai_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_analysis_runs" ADD CONSTRAINT "brand_analysis_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_analysis_statements" ADD CONSTRAINT "brand_analysis_statements_run_id_brand_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."brand_analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_analysis_statements" ADD CONSTRAINT "brand_analysis_statements_observation_id_ai_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."ai_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_analysis_topics" ADD CONSTRAINT "brand_analysis_topics_run_id_brand_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."brand_analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_analysis_evidence_observation_idx" ON "brand_analysis_evidence" USING btree ("observation_id");--> statement-breakpoint
CREATE INDEX "brand_analysis_runs_project_created_idx" ON "brand_analysis_runs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_analysis_runs_one_active_idx" ON "brand_analysis_runs" USING btree ("project_id") WHERE "brand_analysis_runs"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "brand_analysis_statements_run_idx" ON "brand_analysis_statements" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "brand_analysis_statements_observation_idx" ON "brand_analysis_statements" USING btree ("observation_id");--> statement-breakpoint
CREATE INDEX "brand_analysis_topics_run_idx" ON "brand_analysis_topics" USING btree ("run_id");