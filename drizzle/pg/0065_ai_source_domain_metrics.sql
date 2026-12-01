CREATE TABLE "ai_source_domain_metrics" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"domain" text NOT NULL,
	"monthly_visits" integer,
	"domain_rating" integer,
	"fetched_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_source_domain_metrics" ADD CONSTRAINT "ai_source_domain_metrics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_source_domain_metrics_project_domain_idx" ON "ai_source_domain_metrics" USING btree ("project_id","domain");