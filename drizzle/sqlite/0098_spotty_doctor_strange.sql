CREATE TABLE `growth_action_baselines` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`done_at` text NOT NULL,
	`search_finalized_at` text,
	`superseded_at` text,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `growth_action_baselines_action_done_idx` ON `growth_action_baselines` (`action_id`,`done_at`);--> statement-breakpoint
CREATE TABLE `growth_action_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`baseline_id` text NOT NULL,
	`target_id` text,
	`target_key` text NOT NULL,
	`target_label` text NOT NULL,
	`weeks` integer NOT NULL,
	`metric` text NOT NULL,
	`before_from` text NOT NULL,
	`before_to` text NOT NULL,
	`after_from` text NOT NULL,
	`after_to` text NOT NULL,
	`before_value` real,
	`before_sample` integer,
	`after_value` real,
	`after_sample` integer,
	`status` text NOT NULL,
	`reason` text,
	`due_at` text NOT NULL,
	`measured_at` text,
	FOREIGN KEY (`baseline_id`) REFERENCES `growth_action_baselines`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `growth_action_targets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `growth_action_measurements_baseline_key_idx` ON `growth_action_measurements` (`baseline_id`,`weeks`,`metric`,`target_key`);--> statement-breakpoint
CREATE INDEX `growth_action_measurements_status_due_idx` ON `growth_action_measurements` (`status`,`due_at`);--> statement-breakpoint
CREATE INDEX `growth_action_measurements_target_idx` ON `growth_action_measurements` (`target_id`);