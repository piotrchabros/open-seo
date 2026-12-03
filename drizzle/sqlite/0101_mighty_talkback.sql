CREATE TABLE `cited_page_competitors` (
	`cited_page_id` text NOT NULL,
	`domain` text NOT NULL,
	`name` text NOT NULL,
	PRIMARY KEY(`cited_page_id`, `domain`),
	FOREIGN KEY (`cited_page_id`) REFERENCES `cited_pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `cited_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url_key` text NOT NULL,
	`url` text NOT NULL,
	`domain` text NOT NULL,
	`title` text,
	`class` text NOT NULL,
	`class_source` text NOT NULL,
	`rule_key` text,
	`check_status` text DEFAULT 'unchecked' NOT NULL,
	`brand_present` integer,
	`check_error` text,
	`checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cited_pages_project_url_key_idx` ON `cited_pages` (`project_id`,`url_key`);--> statement-breakpoint
ALTER TABLE `growth_action_sources` ADD `cited_page_id` text REFERENCES cited_pages(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `growth_action_sources_cited_page_idx` ON `growth_action_sources` (`cited_page_id`);--> statement-breakpoint
ALTER TABLE `growth_actions` ADD `draft_markdown` text;--> statement-breakpoint
ALTER TABLE `growth_actions` ADD `draft_updated_at` text;