CREATE TABLE "content_item_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"document_id" text,
	"title" text NOT NULL,
	"excerpt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_items" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"prompt_id" text,
	"origin" text NOT NULL,
	"title" text NOT NULL,
	"style" text DEFAULT 'expert_guide' NOT NULL,
	"status" text DEFAULT 'brief' NOT NULL,
	"generation_status" text,
	"author_id" text NOT NULL,
	"publication_url" text,
	"published_at" text,
	"index_state" text,
	"index_checked_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_recommendations" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"type" text NOT NULL,
	"prompt_id" text,
	"content_item_id" text,
	"url" text,
	"reason_key" text NOT NULL,
	"priority" integer NOT NULL,
	"source" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_version_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"position" integer NOT NULL,
	"check" text,
	"summary" text NOT NULL,
	"before_text" text,
	"after_text" text
);
--> statement-breakpoint
CREATE TABLE "content_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"body_markdown" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_item_sources" ADD CONSTRAINT "content_item_sources_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item_sources" ADD CONSTRAINT "content_item_sources_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_recommendations" ADD CONSTRAINT "content_recommendations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_recommendations" ADD CONSTRAINT "content_recommendations_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_recommendations" ADD CONSTRAINT "content_recommendations_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_version_changes" ADD CONSTRAINT "content_version_changes_version_id_content_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."content_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_versions" ADD CONSTRAINT "content_versions_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_item_sources_item_idx" ON "content_item_sources" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "content_item_sources_document_idx" ON "content_item_sources" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "content_items_project_updated_idx" ON "content_items" USING btree ("project_id","updated_at");--> statement-breakpoint
CREATE INDEX "content_items_prompt_idx" ON "content_items" USING btree ("prompt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_recommendations_project_dedupe_idx" ON "content_recommendations" USING btree ("project_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "content_recommendations_project_status_idx" ON "content_recommendations" USING btree ("project_id","status","priority");--> statement-breakpoint
CREATE INDEX "content_recommendations_item_idx" ON "content_recommendations" USING btree ("content_item_id");--> statement-breakpoint
CREATE INDEX "content_recommendations_prompt_idx" ON "content_recommendations" USING btree ("prompt_id");--> statement-breakpoint
CREATE INDEX "content_version_changes_version_idx" ON "content_version_changes" USING btree ("version_id","position");--> statement-breakpoint
CREATE INDEX "content_versions_item_created_idx" ON "content_versions" USING btree ("item_id","created_at");