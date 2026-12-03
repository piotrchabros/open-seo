CREATE TABLE `content_item_synonyms` (
	`item_id` text NOT NULL,
	`position` integer NOT NULL,
	`phrase` text NOT NULL,
	PRIMARY KEY(`item_id`, `position`),
	FOREIGN KEY (`item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `content_items` ADD `topic_id` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `focus_keyphrase` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `seo_title` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `meta_description` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `seo_score` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `readability_score` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `scored_version_id` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `revision_status` text;--> statement-breakpoint
ALTER TABLE `content_items` ADD `revision_red_before` integer;--> statement-breakpoint
ALTER TABLE `content_items` ADD `revision_red_after` integer;--> statement-breakpoint
CREATE INDEX `content_items_project_topic_idx` ON `content_items` (`project_id`,`topic_id`);--> statement-breakpoint
CREATE INDEX `content_items_project_keyphrase_idx` ON `content_items` (`project_id`,`focus_keyphrase`);