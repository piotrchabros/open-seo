CREATE TABLE `content_plan_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`author_user_id` text,
	`due_date` text NOT NULL,
	`placed_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `content_topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_plan_items_topic_idx` ON `content_plan_items` (`topic_id`);--> statement-breakpoint
CREATE INDEX `content_plan_items_project_due_idx` ON `content_plan_items` (`project_id`,`due_date`);--> statement-breakpoint
ALTER TABLE `growth_action_sources` ADD `topic_id` text REFERENCES content_topics(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `growth_action_sources_topic_idx` ON `growth_action_sources` (`topic_id`);--> statement-breakpoint
ALTER TABLE `growth_settings` ADD `monthly_capacity` integer;