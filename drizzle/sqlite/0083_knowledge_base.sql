CREATE TABLE `knowledge_catalogs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text,
	`parent_id` text,
	`topic` text,
	`name` text NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `knowledge_catalogs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_catalogs_shared_name_idx` ON `knowledge_catalogs` (`organization_id`,`name`) WHERE "knowledge_catalogs"."project_id" IS NULL AND "knowledge_catalogs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_catalogs_project_name_idx` ON `knowledge_catalogs` (`project_id`,`name`) WHERE "knowledge_catalogs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `knowledge_catalogs_org_idx` ON `knowledge_catalogs` (`organization_id`,`project_id`);--> statement-breakpoint
CREATE TABLE `knowledge_document_materials` (
	`document_id` text NOT NULL,
	`material` text NOT NULL,
	PRIMARY KEY(`document_id`, `material`),
	FOREIGN KEY (`document_id`) REFERENCES `knowledge_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `knowledge_document_texts` (
	`document_id` text PRIMARY KEY NOT NULL,
	`content` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `knowledge_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `knowledge_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`catalog_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`mime_type` text,
	`source_url` text,
	`char_count` integer NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`error` text,
	`deleted_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`catalog_id`) REFERENCES `knowledge_catalogs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `knowledge_documents_catalog_idx` ON `knowledge_documents` (`catalog_id`);--> statement-breakpoint
CREATE INDEX `knowledge_documents_org_deleted_idx` ON `knowledge_documents` (`organization_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `knowledge_usage` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`chars` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
