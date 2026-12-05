CREATE TABLE "website_audit_competitors" (
	"website_audit_id" text NOT NULL,
	"domain" text NOT NULL,
	"rank" integer NOT NULL,
	"avg_position" real,
	"shared_keywords" integer,
	"organic_keywords" integer,
	"top3" integer,
	"top10" integer,
	"top50" integer,
	CONSTRAINT "website_audit_competitors_website_audit_id_domain_pk" PRIMARY KEY("website_audit_id","domain")
);
--> statement-breakpoint
CREATE TABLE "website_audit_errors" (
	"website_audit_id" text NOT NULL,
	"section" text NOT NULL,
	"message" text NOT NULL,
	CONSTRAINT "website_audit_errors_website_audit_id_section_pk" PRIMARY KEY("website_audit_id","section")
);
--> statement-breakpoint
CREATE TABLE "website_audit_keywords" (
	"id" text PRIMARY KEY NOT NULL,
	"website_audit_id" text NOT NULL,
	"kind" text NOT NULL,
	"rank" integer NOT NULL,
	"seed" text,
	"keyword" text NOT NULL,
	"position" integer,
	"search_volume" integer,
	"difficulty" integer,
	"url" text,
	"etv" real
);
--> statement-breakpoint
CREATE TABLE "website_audit_plugins" (
	"website_audit_id" text NOT NULL,
	"slug" text NOT NULL,
	"version" text,
	"latest_version" text,
	"status" text NOT NULL,
	CONSTRAINT "website_audit_plugins_website_audit_id_slug_pk" PRIMARY KEY("website_audit_id","slug")
);
--> statement-breakpoint
CREATE TABLE "website_audits" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"host" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"max_pages" integer NOT NULL,
	"site_audit_id" text,
	"readiness_audit_id" text,
	"ai_run_id" text,
	"brand_analysis_planned" boolean DEFAULT false NOT NULL,
	"brand_analysis_run_id" text,
	"brand_analysis_error" text,
	"report_id" text,
	"estimated_cost_usd" real,
	"cap_usd" real,
	"organic_traffic" real,
	"organic_keywords" integer,
	"top3" integer,
	"top10" integer,
	"top50" integer,
	"ai_overview_cited_keywords" integer,
	"backlinks" integer,
	"referring_domains" integer,
	"backlink_rank" integer,
	"security_checked" boolean DEFAULT false NOT NULL,
	"https_served" boolean,
	"http_redirects_to_https" boolean,
	"cert_not_after" text,
	"cert_error" text,
	"wordpress_detected" boolean,
	"wp_version_on_site" text,
	"wp_version_exposed" boolean,
	"wp_latest_version" text,
	"xmlrpc_enabled" boolean,
	"debug_log_exposed" boolean,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "website_audit_competitors" ADD CONSTRAINT "website_audit_competitors_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audit_errors" ADD CONSTRAINT "website_audit_errors_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audit_keywords" ADD CONSTRAINT "website_audit_keywords_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audit_plugins" ADD CONSTRAINT "website_audit_plugins_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_site_audit_id_audits_id_fk" FOREIGN KEY ("site_audit_id") REFERENCES "public"."audits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_readiness_audit_id_readiness_audits_id_fk" FOREIGN KEY ("readiness_audit_id") REFERENCES "public"."readiness_audits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_ai_run_id_ai_runs_id_fk" FOREIGN KEY ("ai_run_id") REFERENCES "public"."ai_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_brand_analysis_run_id_brand_analysis_runs_id_fk" FOREIGN KEY ("brand_analysis_run_id") REFERENCES "public"."brand_analysis_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audits" ADD CONSTRAINT "website_audits_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_audit_keywords_audit_kind_rank_idx" ON "website_audit_keywords" USING btree ("website_audit_id","kind","rank");--> statement-breakpoint
CREATE INDEX "website_audits_project_created_idx" ON "website_audits" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "website_audits_site_audit_idx" ON "website_audits" USING btree ("site_audit_id");--> statement-breakpoint
CREATE INDEX "website_audits_ai_run_idx" ON "website_audits" USING btree ("ai_run_id");