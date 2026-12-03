CREATE TABLE "content_item_synonyms" (
	"item_id" text NOT NULL,
	"position" integer NOT NULL,
	"phrase" text NOT NULL,
	CONSTRAINT "content_item_synonyms_item_id_position_pk" PRIMARY KEY("item_id","position")
);
--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "topic_id" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "focus_keyphrase" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "seo_title" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "meta_description" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "seo_score" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "readability_score" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "scored_version_id" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "revision_status" text;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "revision_red_before" integer;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "revision_red_after" integer;--> statement-breakpoint
ALTER TABLE "content_item_synonyms" ADD CONSTRAINT "content_item_synonyms_item_id_content_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_items_project_topic_idx" ON "content_items" USING btree ("project_id","topic_id");--> statement-breakpoint
CREATE INDEX "content_items_project_keyphrase_idx" ON "content_items" USING btree ("project_id","focus_keyphrase");