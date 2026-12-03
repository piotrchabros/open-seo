CREATE TABLE `content_keyword_fetches` (
	`project_id` text NOT NULL,
	`competitor_domain` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`fetched_at` text NOT NULL,
	`row_count` integer NOT NULL,
	PRIMARY KEY(`project_id`, `competitor_domain`, `location_code`, `language_code`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `content_keyword_pages` (
	`keyword_id` text NOT NULL,
	`url_key` text NOT NULL,
	`url` text NOT NULL,
	`clicks` integer NOT NULL,
	`impressions` integer NOT NULL,
	`position` real NOT NULL,
	PRIMARY KEY(`keyword_id`, `url_key`),
	FOREIGN KEY (`keyword_id`) REFERENCES `content_topic_keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `content_keyword_sources` (
	`keyword_id` text NOT NULL,
	`source` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`position` real,
	`collected_at` text NOT NULL,
	PRIMARY KEY(`keyword_id`, `source`, `detail`),
	FOREIGN KEY (`keyword_id`) REFERENCES `content_topic_keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `content_topic_builds` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text NOT NULL,
	`instance_id` text,
	`grouping_mode` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`search_from` text,
	`search_to` text,
	`keyword_count` integer,
	`estimated_cost_usd` real NOT NULL,
	`cap_usd` real NOT NULL,
	`actual_cost_usd` real DEFAULT 0 NOT NULL,
	`partial_reason` text,
	`error` text,
	`created_by_user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_topic_builds_one_active_idx` ON `content_topic_builds` (`project_id`) WHERE "content_topic_builds"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE TABLE `content_topic_keywords` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`keyword` text NOT NULL,
	`topic_id` text,
	`is_main` integer DEFAULT false NOT NULL,
	`placement` text NOT NULL,
	`set_aside_reason` text,
	`search_clicks` integer,
	`search_impressions` integer,
	`search_position` real,
	`search_from` text,
	`search_to` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `content_topics`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_topic_keywords_project_keyword_idx` ON `content_topic_keywords` (`project_id`,`keyword`);--> statement-breakpoint
CREATE INDEX `content_topic_keywords_topic_idx` ON `content_topic_keywords` (`topic_id`);--> statement-breakpoint
CREATE TABLE `content_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`origin` text NOT NULL,
	`intent` text,
	`status` text DEFAULT 'active' NOT NULL,
	`merged_into_topic_id` text,
	`pinned` integer DEFAULT false NOT NULL,
	`edited_by_user` integer DEFAULT false NOT NULL,
	`recommendation` text NOT NULL,
	`reason_key` text NOT NULL,
	`target_url` text,
	`target_url_key` text,
	`score` integer NOT NULL,
	`factor_demand` real,
	`factor_difficulty` real,
	`factor_competitor_gap` real,
	`factor_fit` real,
	`factor_ai_visibility` real,
	`factor_confidence` real,
	`action_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_topics_action_idx` ON `content_topics` (`action_id`);--> statement-breakpoint
CREATE INDEX `content_topics_project_status_score_idx` ON `content_topics` (`project_id`,`status`,`score`);--> statement-breakpoint
ALTER TABLE `growth_settings` ADD `cannibalization_days` integer DEFAULT 90 NOT NULL;