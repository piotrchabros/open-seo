CREATE TABLE "report_crm_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"report_id" text NOT NULL,
	"via" text NOT NULL,
	"target_url" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"crm_document_id" text NOT NULL,
	"crm_url" text NOT NULL,
	"version" integer NOT NULL,
	"pdf_status" text NOT NULL,
	"pdf_url" text,
	"created_by_user_id" text NOT NULL,
	"created_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_crm_deliveries" ADD CONSTRAINT "report_crm_deliveries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_crm_deliveries" ADD CONSTRAINT "report_crm_deliveries_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_crm_deliveries_report_idx" ON "report_crm_deliveries" USING btree ("project_id","report_id","created_at");