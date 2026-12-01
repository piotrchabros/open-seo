CREATE TABLE "readiness_audits" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"url_count" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"completed_at" text,
	"duration_ms" integer
);
--> statement-breakpoint
CREATE TABLE "readiness_checks" (
	"result_id" text NOT NULL,
	"check" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" text,
	CONSTRAINT "readiness_checks_result_id_check_pk" PRIMARY KEY("result_id","check")
);
--> statement-breakpoint
CREATE TABLE "readiness_results" (
	"id" text PRIMARY KEY NOT NULL,
	"audit_id" text NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"reading_age" real,
	"question_ratio" integer,
	"passed" integer,
	"applicable" integer
);
--> statement-breakpoint
ALTER TABLE "readiness_audits" ADD CONSTRAINT "readiness_audits_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readiness_checks" ADD CONSTRAINT "readiness_checks_result_id_readiness_results_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."readiness_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readiness_results" ADD CONSTRAINT "readiness_results_audit_id_readiness_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."readiness_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "readiness_audits_project_created_idx" ON "readiness_audits" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "readiness_results_audit_url_idx" ON "readiness_results" USING btree ("audit_id","url");