CREATE TABLE `growth_action_events` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_user_id` text,
	`actor_label` text,
	`reason` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `growth_action_events_action_created_idx` ON `growth_action_events` (`action_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `growth_action_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`evidence_key` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`value_text` text,
	`provenance` text NOT NULL,
	`from_date` text,
	`observed_at` text NOT NULL,
	`sample_size` integer,
	`engines` text,
	`href` text,
	`source_id` text,
	`observation_id` text,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `growth_action_sources`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`observation_id`) REFERENCES `ai_observations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `growth_action_evidence_action_key_idx` ON `growth_action_evidence` (`action_id`,`evidence_key`);--> statement-breakpoint
CREATE INDEX `growth_action_evidence_source_idx` ON `growth_action_evidence` (`source_id`);--> statement-breakpoint
CREATE INDEX `growth_action_evidence_observation_idx` ON `growth_action_evidence` (`observation_id`);--> statement-breakpoint
CREATE TABLE `growth_action_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`action_id` text NOT NULL,
	`kind` text NOT NULL,
	`state` text NOT NULL,
	`source_key` text NOT NULL,
	`label` text NOT NULL,
	`content_recommendation_id` text,
	`schema_recommendation_id` text,
	`audit_id` text,
	`issue_type` text,
	`last_seen_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_recommendation_id`) REFERENCES `content_recommendations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`schema_recommendation_id`) REFERENCES `schema_recommendations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`audit_id`) REFERENCES `audits`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `growth_action_sources_project_key_idx` ON `growth_action_sources` (`project_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `growth_action_sources_action_idx` ON `growth_action_sources` (`action_id`);--> statement-breakpoint
CREATE INDEX `growth_action_sources_content_rec_idx` ON `growth_action_sources` (`content_recommendation_id`);--> statement-breakpoint
CREATE INDEX `growth_action_sources_schema_rec_idx` ON `growth_action_sources` (`schema_recommendation_id`);--> statement-breakpoint
CREATE INDEX `growth_action_sources_audit_idx` ON `growth_action_sources` (`audit_id`);--> statement-breakpoint
CREATE TABLE `growth_action_targets` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_key` text NOT NULL,
	`label` text NOT NULL,
	`prompt_id` text,
	`url` text,
	`keyword` text,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`prompt_id`) REFERENCES `ai_prompts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `growth_action_targets_action_key_idx` ON `growth_action_targets` (`action_id`,`target_key`);--> statement-breakpoint
CREATE INDEX `growth_action_targets_prompt_idx` ON `growth_action_targets` (`prompt_id`);--> statement-breakpoint
CREATE TABLE `growth_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`type` text NOT NULL,
	`origin` text NOT NULL,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`theme` text NOT NULL,
	`reason` text NOT NULL,
	`steps` text NOT NULL,
	`opportunity` text NOT NULL,
	`effort` text NOT NULL,
	`system_opportunity` text,
	`score` integer,
	`factor_demand` real,
	`factor_gap` real,
	`factor_business` real,
	`factor_confidence` real,
	`small_sample` integer DEFAULT false NOT NULL,
	`text_edited_at` text,
	`rating_edited_at` text,
	`assignee_user_id` text,
	`created_by_user_id` text,
	`due_date` text,
	`content_item_id` text,
	`detected_at` text,
	`problem_resolved_at` text,
	`done_at` text,
	`status_changed_at` text,
	`resolved_automatically` integer DEFAULT false NOT NULL,
	`dismissed_opportunity` text,
	`return_reason` text,
	`last_event_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `growth_actions_project_dedupe_idx` ON `growth_actions` (`project_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `growth_actions_project_status_score_idx` ON `growth_actions` (`project_id`,`status`,`score`);--> statement-breakpoint
CREATE INDEX `growth_actions_content_item_idx` ON `growth_actions` (`content_item_id`);--> statement-breakpoint
CREATE TABLE `growth_settings` (
	`project_id` text PRIMARY KEY NOT NULL,
	`actions_synced_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `content_recommendations` ADD `closed_by_user` integer DEFAULT false NOT NULL;