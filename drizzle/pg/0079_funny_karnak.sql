CREATE TABLE "cited_page_competitors" (
	"cited_page_id" text NOT NULL,
	"domain" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "cited_page_competitors_cited_page_id_domain_pk" PRIMARY KEY("cited_page_id","domain")
);
--> statement-breakpoint
CREATE TABLE "cited_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url_key" text NOT NULL,
	"url" text NOT NULL,
	"domain" text NOT NULL,
	"title" text,
	"class" text NOT NULL,
	"class_source" text NOT NULL,
	"rule_key" text,
	"check_status" text DEFAULT 'unchecked' NOT NULL,
	"brand_present" boolean,
	"check_error" text,
	"checked_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD COLUMN "cited_page_id" text;--> statement-breakpoint
ALTER TABLE "growth_actions" ADD COLUMN "draft_markdown" text;--> statement-breakpoint
ALTER TABLE "growth_actions" ADD COLUMN "draft_updated_at" text;--> statement-breakpoint
ALTER TABLE "cited_page_competitors" ADD CONSTRAINT "cited_page_competitors_cited_page_id_cited_pages_id_fk" FOREIGN KEY ("cited_page_id") REFERENCES "public"."cited_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cited_pages" ADD CONSTRAINT "cited_pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cited_pages_project_url_key_idx" ON "cited_pages" USING btree ("project_id","url_key");--> statement-breakpoint
ALTER TABLE "growth_action_sources" ADD CONSTRAINT "growth_action_sources_cited_page_id_cited_pages_id_fk" FOREIGN KEY ("cited_page_id") REFERENCES "public"."cited_pages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_action_sources_cited_page_idx" ON "growth_action_sources" USING btree ("cited_page_id");