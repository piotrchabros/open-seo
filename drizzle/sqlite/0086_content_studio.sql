CREATE TABLE `content_item_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`document_id` text,
	`title` text NOT NULL,
	`excerpt` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `knowledge_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `content_item_sources_item_idx` ON `content_item_sources` (`item_id`);--> statement-breakpoint
CREATE INDEX `content_item_sources_document_idx` ON `content_item_sources` (`document_id`);--> statement-breakpoint
CREATE TABLE `content_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`prompt_id` text,
	`origin` text NOT NULL,
	`title` text NOT NULL,
	`style` text DEFAULT 'expert_guide' NOT NULL,
	`status` text DEFAULT 'brief' NOT NULL,
	`generation_status` text,
	`author_id` text NOT NULL,
	`publication_url` text,
	`published_at` text,
	`index_state` text,
	`index_checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`prompt_id`) REFERENCES `ai_prompts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `content_items_project_updated_idx` ON `content_items` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `content_items_prompt_idx` ON `content_items` (`prompt_id`);--> statement-breakpoint
CREATE TABLE `content_recommendations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`type` text NOT NULL,
	`prompt_id` text,
	`content_item_id` text,
	`url` text,
	`reason_key` text NOT NULL,
	`priority` integer NOT NULL,
	`source` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`prompt_id`) REFERENCES `ai_prompts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_recommendations_project_dedupe_idx` ON `content_recommendations` (`project_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `content_recommendations_project_status_idx` ON `content_recommendations` (`project_id`,`status`,`priority`);--> statement-breakpoint
CREATE INDEX `content_recommendations_item_idx` ON `content_recommendations` (`content_item_id`);--> statement-breakpoint
CREATE INDEX `content_recommendations_prompt_idx` ON `content_recommendations` (`prompt_id`);--> statement-breakpoint
CREATE TABLE `content_version_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`position` integer NOT NULL,
	`check` text,
	`summary` text NOT NULL,
	`before_text` text,
	`after_text` text,
	FOREIGN KEY (`version_id`) REFERENCES `content_versions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `content_version_changes_version_idx` ON `content_version_changes` (`version_id`,`position`);--> statement-breakpoint
CREATE TABLE `content_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`kind` text NOT NULL,
	`body_markdown` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `content_versions_item_created_idx` ON `content_versions` (`item_id`,`created_at`);