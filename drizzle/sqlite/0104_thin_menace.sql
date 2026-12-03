CREATE TABLE `growth_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`instance_id` text,
	`created_by_user_id` text,
	`created_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`estimated_cost_usd` real NOT NULL,
	`cap_usd` real NOT NULL,
	`actual_cost_usd` real DEFAULT 0 NOT NULL,
	`summary` text,
	`summary_source` text,
	`partial_reason` text,
	`skip_reason` text,
	`error` text,
	`viewed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `growth_analyses_project_created_idx` ON `growth_analyses` (`project_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `growth_analyses_one_active_idx` ON `growth_analyses` (`project_id`) WHERE "growth_analyses"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE TABLE `growth_analysis_actions` (
	`analysis_id` text NOT NULL,
	`action_id` text NOT NULL,
	`rank` integer NOT NULL,
	`top_step` integer,
	`outcome` text NOT NULL,
	`title` text NOT NULL,
	`score` integer NOT NULL,
	`opportunity` text NOT NULL,
	`text_source` text NOT NULL,
	PRIMARY KEY(`analysis_id`, `action_id`),
	FOREIGN KEY (`analysis_id`) REFERENCES `growth_analyses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `growth_analysis_inputs` (
	`analysis_id` text NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`row_count` integer,
	`from_date` text,
	`to_date` text,
	PRIMARY KEY(`analysis_id`, `source`),
	FOREIGN KEY (`analysis_id`) REFERENCES `growth_analyses`(`id`) ON UPDATE no action ON DELETE cascade
);
