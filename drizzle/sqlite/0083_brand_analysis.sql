CREATE TABLE `brand_analysis_evidence` (
	`topic_id` text NOT NULL,
	`observation_id` text NOT NULL,
	PRIMARY KEY(`topic_id`, `observation_id`),
	FOREIGN KEY (`topic_id`) REFERENCES `brand_analysis_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`observation_id`) REFERENCES `ai_observations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brand_analysis_evidence_observation_idx` ON `brand_analysis_evidence` (`observation_id`);--> statement-breakpoint
CREATE TABLE `brand_analysis_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`window_start` text NOT NULL,
	`window_end` text NOT NULL,
	`answers_analysed` integer,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brand_analysis_runs_project_created_idx` ON `brand_analysis_runs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `brand_analysis_runs_one_active_idx` ON `brand_analysis_runs` (`project_id`) WHERE "brand_analysis_runs"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE TABLE `brand_analysis_statements` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`observation_id` text NOT NULL,
	`statement` text NOT NULL,
	`conflicts_with` text NOT NULL,
	`explanation` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `brand_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`observation_id`) REFERENCES `ai_observations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brand_analysis_statements_run_idx` ON `brand_analysis_statements` (`run_id`);--> statement-breakpoint
CREATE INDEX `brand_analysis_statements_observation_idx` ON `brand_analysis_statements` (`observation_id`);--> statement-breakpoint
CREATE TABLE `brand_analysis_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`topic` text NOT NULL,
	`prompt_count` integer NOT NULL,
	`leader_name` text NOT NULL,
	`leader_domain` text NOT NULL,
	`leader_engines` integer NOT NULL,
	`engines_total` integer NOT NULL,
	`leader_avg_position` real,
	`gap_pct` integer NOT NULL,
	`why_leader_wins` text,
	`why_we_miss` text,
	FOREIGN KEY (`run_id`) REFERENCES `brand_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brand_analysis_topics_run_idx` ON `brand_analysis_topics` (`run_id`);