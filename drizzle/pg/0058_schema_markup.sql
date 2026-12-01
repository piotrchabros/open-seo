CREATE TABLE "project_profile_links" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_profiles" (
	"project_id" text PRIMARY KEY NOT NULL,
	"legal_name" text,
	"logo_url" text,
	"street" text,
	"locality" text,
	"region" text,
	"postal_code" text,
	"country_code" text,
	"phone" text,
	"email" text,
	"founding_date" text,
	"updated_at" text NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schema_check_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"check_id" text NOT NULL,
	"url" text NOT NULL,
	"status" text NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "schema_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"mode" text NOT NULL,
	"root_url" text NOT NULL,
	"domain" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" text NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
CREATE TABLE "schema_page_issues" (
	"id" text PRIMARY KEY NOT NULL,
	"page_id" text NOT NULL,
	"type" text NOT NULL,
	"property" text,
	"severity" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schema_page_types" (
	"page_id" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "schema_page_types_page_id_type_pk" PRIMARY KEY("page_id","type")
);
--> statement-breakpoint
CREATE TABLE "schema_recommendations" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"domain" text NOT NULL,
	"schema_type" text NOT NULL,
	"scope" text NOT NULL,
	"page_url" text,
	"stage" text DEFAULT 'generate' NOT NULL,
	"priority" integer NOT NULL,
	"reason_key" text NOT NULL,
	"source_check_id" text NOT NULL,
	"generated_markup" text,
	"deployed_at" text,
	"resolved_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_profile_links" ADD CONSTRAINT "project_profile_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_profiles" ADD CONSTRAINT "project_profiles_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_check_pages" ADD CONSTRAINT "schema_check_pages_check_id_schema_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."schema_checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_checks" ADD CONSTRAINT "schema_checks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_page_issues" ADD CONSTRAINT "schema_page_issues_page_id_schema_check_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."schema_check_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_page_types" ADD CONSTRAINT "schema_page_types_page_id_schema_check_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."schema_check_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_recommendations" ADD CONSTRAINT "schema_recommendations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_recommendations" ADD CONSTRAINT "schema_recommendations_source_check_id_schema_checks_id_fk" FOREIGN KEY ("source_check_id") REFERENCES "public"."schema_checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_profile_links_project_url_idx" ON "project_profile_links" USING btree ("project_id","url");--> statement-breakpoint
CREATE INDEX "schema_check_pages_check_idx" ON "schema_check_pages" USING btree ("check_id");--> statement-breakpoint
CREATE INDEX "schema_checks_project_created_idx" ON "schema_checks" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "schema_recommendations_project_domain_idx" ON "schema_recommendations" USING btree ("project_id","domain");--> statement-breakpoint
CREATE UNIQUE INDEX "schema_recommendations_open_idx" ON "schema_recommendations" USING btree ("project_id","domain","schema_type",(CASE WHEN "page_url" IS NULL THEN '' ELSE "page_url" END)) WHERE "schema_recommendations"."stage" NOT IN ('resolved', 'dismissed');