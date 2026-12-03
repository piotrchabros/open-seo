CREATE TABLE "growth_action_events" (
	"id" text PRIMARY KEY NOT NULL,
	"action_id" text NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_user_id" text,
	"actor_label" text,
	"reason" text NOT NULL,
	"note" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "growth_action_evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"action_id" text NOT NULL,
	"evidence_key" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"value_text" text,
	"provenance" text NOT NULL,
	"from_date" text,
	"observed_at" text NOT NULL,
	"sample_size" integer,
	"engines" text,
	"href" text,
	"source_id" text,
	"observation_id" text
);
--> statement-breakpoint
CREATE TABLE "growth_action_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"action_id" text NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"source_key" text NOT NULL,
	"label" text NOT NULL,
	"content_recommendation_id" text,
	"schema_recommendation_id" text,
	"audit_id" text,
	"issue_type" text,
	"last_seen_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "growth_action_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"action_id" text NOT NULL,
	"kind" text NOT NULL,
	"target_key" text NOT NULL,
	"label" text NOT NULL,
	"prompt_id" text,
	"url" text,
	"keyword" text
);
--> statement-breakpoint
CREATE TABLE "growth_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"type" text NOT NULL,
	"origin" text NOT NULL,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"theme" text NOT NULL,
	"reason" text NOT NULL,
	"steps" text NOT NULL,
	"opportunity" text NOT NULL,
	"effort" text NOT NULL,
	"system_opportunity" text,
	"score" integer,
	"factor_demand" real,
	"factor_gap" real,
	"factor_business" real,
	"factor_confidence" real,
	"small_sample" boolean DEFAULT false NOT NULL,
	"text_edited_at" text,
	"rating_edited_at" text,
	"assignee_user_id" text,
	"created_by_user_id" text,
	"due_date" text,
	"content_item_id" text,
	"detected_at" text,
	"problem_resolved_at" text,
	"done_at" text,
	"status_changed_at" text,
	"resolved_automatically" boolean DEFAULT false NOT NULL,
	"dismissed_opportunity" text,
	"return_reason" text,
	"last_event_id" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "growth_settings" (
	"project_id" text PRIMARY KEY NOT NULL,
	"actions_synced_at" text
);
--> statement-breakpoint
ALTER TABLE "content_recommendations" ADD COLUMN "closed_by_user" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_action_events" ADD CONSTRAINT "growth_action_events_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_evidence" ADD CONSTRAINT "growth_action_evidence_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_evidence" ADD CONSTRAINT "growth_action_evidence_source_id_growth_action_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."growth_action_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_evidence" ADD CONSTRAINT "growth_action_evidence_observation_id_ai_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."ai_observations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_content_recommendation_id_content_recommendations_id_fk" FOREIGN KEY ("content_recommendation_id") REFERENCES "public"."content_recommendations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_schema_recommendation_id_schema_recommendations_id_fk" FOREIGN KEY ("schema_recommendation_id") REFERENCES "public"."schema_recommendations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_targets" ADD CONSTRAINT "growth_action_targets_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_targets" ADD CONSTRAINT "growth_action_targets_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_actions" ADD CONSTRAINT "growth_actions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_actions" ADD CONSTRAINT "growth_actions_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD CONSTRAINT "growth_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_action_events_action_created_idx" ON "growth_action_events" USING btree ("action_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_action_evidence_action_key_idx" ON "growth_action_evidence" USING btree ("action_id","evidence_key");--> statement-breakpoint
CREATE INDEX "growth_action_evidence_source_idx" ON "growth_action_evidence" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "growth_action_evidence_observation_idx" ON "growth_action_evidence" USING btree ("observation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_action_sources_project_key_idx" ON "growth_action_sources" USING btree ("project_id","source_key");--> statement-breakpoint
CREATE INDEX "growth_action_sources_action_idx" ON "growth_action_sources" USING btree ("action_id");--> statement-breakpoint
CREATE INDEX "growth_action_sources_content_rec_idx" ON "growth_action_sources" USING btree ("content_recommendation_id");--> statement-breakpoint
CREATE INDEX "growth_action_sources_schema_rec_idx" ON "growth_action_sources" USING btree ("schema_recommendation_id");--> statement-breakpoint
CREATE INDEX "growth_action_sources_audit_idx" ON "growth_action_sources" USING btree ("audit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_action_targets_action_key_idx" ON "growth_action_targets" USING btree ("action_id","target_key");--> statement-breakpoint
CREATE INDEX "growth_action_targets_prompt_idx" ON "growth_action_targets" USING btree ("prompt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_actions_project_dedupe_idx" ON "growth_actions" USING btree ("project_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "growth_actions_project_status_score_idx" ON "growth_actions" USING btree ("project_id","status","score");--> statement-breakpoint
CREATE INDEX "growth_actions_content_item_idx" ON "growth_actions" USING btree ("content_item_id");