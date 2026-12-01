CREATE TABLE "knowledge_catalogs" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"parent_id" text,
	"topic" text,
	"name" text NOT NULL,
	"deleted_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_document_materials" (
	"document_id" text NOT NULL,
	"material" text NOT NULL,
	CONSTRAINT "knowledge_document_materials_document_id_material_pk" PRIMARY KEY("document_id","material")
);
--> statement-breakpoint
CREATE TABLE "knowledge_document_texts" (
	"document_id" text PRIMARY KEY NOT NULL,
	"content" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"catalog_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"mime_type" text,
	"source_url" text,
	"char_count" integer NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"error" text,
	"deleted_at" text,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_usage" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"chars" integer DEFAULT 0 NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_catalogs" ADD CONSTRAINT "knowledge_catalogs_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_catalogs" ADD CONSTRAINT "knowledge_catalogs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_catalogs" ADD CONSTRAINT "knowledge_catalogs_parent_id_knowledge_catalogs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."knowledge_catalogs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_document_materials" ADD CONSTRAINT "knowledge_document_materials_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_document_texts" ADD CONSTRAINT "knowledge_document_texts_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_catalog_id_knowledge_catalogs_id_fk" FOREIGN KEY ("catalog_id") REFERENCES "public"."knowledge_catalogs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_usage" ADD CONSTRAINT "knowledge_usage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_catalogs_shared_name_idx" ON "knowledge_catalogs" USING btree ("organization_id","name") WHERE "knowledge_catalogs"."project_id" IS NULL AND "knowledge_catalogs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_catalogs_project_name_idx" ON "knowledge_catalogs" USING btree ("project_id","name") WHERE "knowledge_catalogs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "knowledge_catalogs_org_idx" ON "knowledge_catalogs" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "knowledge_documents_catalog_idx" ON "knowledge_documents" USING btree ("catalog_id");--> statement-breakpoint
CREATE INDEX "knowledge_documents_org_deleted_idx" ON "knowledge_documents" USING btree ("organization_id","deleted_at");