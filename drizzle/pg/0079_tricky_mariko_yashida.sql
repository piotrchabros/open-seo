CREATE TABLE "content_plan_items" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"author_user_id" text,
	"due_date" text NOT NULL,
	"placed_by" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD COLUMN "topic_id" text;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "monthly_capacity" integer;--> statement-breakpoint
ALTER TABLE "content_plan_items" ADD CONSTRAINT "content_plan_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_plan_items" ADD CONSTRAINT "content_plan_items_topic_id_content_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."content_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_plan_items_topic_idx" ON "content_plan_items" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "content_plan_items_project_due_idx" ON "content_plan_items" USING btree ("project_id","due_date");--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_topic_id_content_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."content_topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_action_sources_topic_idx" ON "growth_action_sources" USING btree ("topic_id");