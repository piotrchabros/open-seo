CREATE TABLE "content_keyword_fetches" (
	"project_id" text NOT NULL,
	"competitor_domain" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"fetched_at" text NOT NULL,
	"row_count" integer NOT NULL,
	CONSTRAINT "content_keyword_fetches_pk" PRIMARY KEY("project_id","competitor_domain","location_code","language_code")
);
--> statement-breakpoint
CREATE TABLE "content_keyword_pages" (
	"keyword_id" text NOT NULL,
	"url_key" text NOT NULL,
	"url" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"position" real NOT NULL,
	CONSTRAINT "content_keyword_pages_keyword_id_url_key_pk" PRIMARY KEY("keyword_id","url_key")
);
--> statement-breakpoint
CREATE TABLE "content_keyword_sources" (
	"keyword_id" text NOT NULL,
	"source" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"position" real,
	"collected_at" text NOT NULL,
	CONSTRAINT "content_keyword_sources_keyword_id_source_detail_pk" PRIMARY KEY("keyword_id","source","detail")
);
--> statement-breakpoint
CREATE TABLE "content_topic_builds" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"status" text NOT NULL,
	"instance_id" text,
	"grouping_mode" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"search_from" text,
	"search_to" text,
	"keyword_count" integer,
	"estimated_cost_usd" real NOT NULL,
	"cap_usd" real NOT NULL,
	"actual_cost_usd" real DEFAULT 0 NOT NULL,
	"partial_reason" text,
	"error" text,
	"created_by_user_id" text NOT NULL,
	"created_at" text NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
CREATE TABLE "content_topic_keywords" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"keyword" text NOT NULL,
	"topic_id" text,
	"is_main" boolean DEFAULT false NOT NULL,
	"placement" text NOT NULL,
	"set_aside_reason" text,
	"search_clicks" integer,
	"search_impressions" integer,
	"search_position" real,
	"search_from" text,
	"search_to" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_topics" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"intent" text,
	"status" text DEFAULT 'active' NOT NULL,
	"merged_into_topic_id" text,
	"pinned" boolean DEFAULT false NOT NULL,
	"edited_by_user" boolean DEFAULT false NOT NULL,
	"recommendation" text NOT NULL,
	"reason_key" text NOT NULL,
	"target_url" text,
	"target_url_key" text,
	"score" integer NOT NULL,
	"factor_demand" real,
	"factor_difficulty" real,
	"factor_competitor_gap" real,
	"factor_fit" real,
	"factor_ai_visibility" real,
	"factor_confidence" real,
	"action_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "cannibalization_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_keyword_fetches" ADD CONSTRAINT "content_keyword_fetches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_keyword_pages" ADD CONSTRAINT "content_keyword_pages_keyword_id_content_topic_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."content_topic_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_keyword_sources" ADD CONSTRAINT "content_keyword_sources_keyword_id_content_topic_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."content_topic_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topic_builds" ADD CONSTRAINT "content_topic_builds_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topic_keywords" ADD CONSTRAINT "content_topic_keywords_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topic_keywords" ADD CONSTRAINT "content_topic_keywords_topic_id_content_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."content_topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topics" ADD CONSTRAINT "content_topics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_topics" ADD CONSTRAINT "content_topics_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_topic_builds_one_active_idx" ON "content_topic_builds" USING btree ("project_id") WHERE "content_topic_builds"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "content_topic_keywords_project_keyword_idx" ON "content_topic_keywords" USING btree ("project_id","keyword");--> statement-breakpoint
CREATE INDEX "content_topic_keywords_topic_idx" ON "content_topic_keywords" USING btree ("topic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_topics_action_idx" ON "content_topics" USING btree ("action_id");--> statement-breakpoint
CREATE INDEX "content_topics_project_status_score_idx" ON "content_topics" USING btree ("project_id","status","score");