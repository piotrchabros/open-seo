CREATE TABLE `alert_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`rule_id` text,
	`rule_kind` text NOT NULL,
	`area` text NOT NULL,
	`incident_key` text NOT NULL,
	`scope_type` text NOT NULL,
	`scope_key` text NOT NULL,
	`asset_id` text,
	`status` text NOT NULL,
	`severity` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`metric` text NOT NULL,
	`current_value` real,
	`baseline_value` real,
	`delta` real,
	`comparison` text NOT NULL,
	`comparison_start` text,
	`comparison_end` text,
	`source` text NOT NULL,
	`suggested_fix` text NOT NULL,
	`detected_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`resolved_at` text,
	`resolved_value` real,
	`resolution_reason` text,
	`muted_until` text,
	`assignee_user_id` text,
	`action_id` text,
	`last_run_id` text,
	`notified_severity` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rule_id`) REFERENCES `threshold_rules`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`asset_id`) REFERENCES `monitored_assets`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`action_id`) REFERENCES `growth_actions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`last_run_id`) REFERENCES `monitor_runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_incidents_open_key_unique` ON `alert_incidents` (`project_id`,`incident_key`) WHERE "alert_incidents"."status" <> 'resolved';--> statement-breakpoint
CREATE INDEX `alert_incidents_project_status_idx` ON `alert_incidents` (`project_id`,`status`,`severity`);--> statement-breakpoint
CREATE INDEX `alert_incidents_assignee_idx` ON `alert_incidents` (`assignee_user_id`,`status`);--> statement-breakpoint
CREATE INDEX `alert_incidents_key_resolved_idx` ON `alert_incidents` (`project_id`,`incident_key`,`resolved_at`);--> statement-breakpoint
CREATE TABLE `backlink_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`domain_id` text,
	`backlink_id` text,
	`old_value` text,
	`new_value` text,
	`detected_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `monitor_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`domain_id`) REFERENCES `monitored_backlink_domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_id`) REFERENCES `monitored_backlinks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `backlink_changes_project_detected_idx` ON `backlink_changes` (`project_id`,`detected_at`);--> statement-breakpoint
CREATE INDEX `backlink_changes_project_kind_idx` ON `backlink_changes` (`project_id`,`kind`);--> statement-breakpoint
CREATE INDEX `backlink_changes_run_idx` ON `backlink_changes` (`run_id`);--> statement-breakpoint
CREATE TABLE `incident_events` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`kind` text NOT NULL,
	`actor_user_id` text,
	`from_value` text,
	`to_value` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`incident_id`) REFERENCES `alert_incidents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `incident_events_incident_created_idx` ON `incident_events` (`incident_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `incident_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`value_text` text NOT NULL,
	`href` text,
	`backlink_change_id` text,
	`observed_at` text NOT NULL,
	FOREIGN KEY (`incident_id`) REFERENCES `alert_incidents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_change_id`) REFERENCES `backlink_changes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `incident_evidence_incident_idx` ON `incident_evidence` (`incident_id`);--> statement-breakpoint
CREATE TABLE `metric_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`run_id` text NOT NULL,
	`metric` text NOT NULL,
	`scope_type` text NOT NULL,
	`scope_key` text NOT NULL,
	`asset_id` text,
	`collected_at` text NOT NULL,
	`period_start` text,
	`period_end` text,
	`value` real,
	`text_value` text,
	`previous_value` real,
	`sample_size` real,
	`source` text NOT NULL,
	`data_quality` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `monitor_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `monitored_assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `metric_snapshots_lookup_idx` ON `metric_snapshots` (`project_id`,`metric`,`scope_key`,`collected_at`);--> statement-breakpoint
CREATE INDEX `metric_snapshots_run_idx` ON `metric_snapshots` (`run_id`);--> statement-breakpoint
CREATE INDEX `metric_snapshots_collected_idx` ON `metric_snapshots` (`collected_at`);--> statement-breakpoint
CREATE TABLE `monitor_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`monitor` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`error_message` text,
	`estimated_credits` integer,
	`credits_used` integer DEFAULT 0 NOT NULL,
	`source_run_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `monitor_runs_project_monitor_started_idx` ON `monitor_runs` (`project_id`,`monitor`,`started_at`);--> statement-breakpoint
CREATE INDEX `monitor_runs_started_idx` ON `monitor_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `monitor_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`monitor` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`frequency` text NOT NULL,
	`next_check_at` text,
	`last_success_at` text,
	`baseline_run_id` text,
	`last_skip_reason` text,
	`last_estimated_credits` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitor_schedules_project_monitor_unique` ON `monitor_schedules` (`project_id`,`monitor`);--> statement-breakpoint
CREATE INDEX `monitor_schedules_due_idx` ON `monitor_schedules` (`enabled`,`next_check_at`);--> statement-breakpoint
CREATE TABLE `monitored_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`type` text NOT NULL,
	`url` text,
	`url_key` text,
	`is_home` integer DEFAULT false NOT NULL,
	`is_money_page` integer DEFAULT false NOT NULL,
	`rank_keyword_id` text,
	`keyword_group` text,
	`ai_prompt_group` text,
	`competitor_domain` text,
	`priority` integer DEFAULT 2 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rank_keyword_id`) REFERENCES `rank_tracking_keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitored_assets_project_url_unique` ON `monitored_assets` (`project_id`,`url_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `monitored_assets_project_keyword_unique` ON `monitored_assets` (`project_id`,`rank_keyword_id`);--> statement-breakpoint
CREATE INDEX `monitored_assets_project_type_idx` ON `monitored_assets` (`project_id`,`type`);--> statement-breakpoint
CREATE TABLE `monitored_backlink_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`domain` text NOT NULL,
	`mark` text,
	`rank` integer,
	`backlinks_count` integer DEFAULT 0 NOT NULL,
	`spam_score` integer,
	`provider_first_seen` text,
	`first_seen_run_id` text,
	`last_seen_run_id` text,
	`lost_run_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitored_backlink_domains_project_domain_unique` ON `monitored_backlink_domains` (`project_id`,`domain`);--> statement-breakpoint
CREATE TABLE `monitored_backlinks` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`domain_id` text NOT NULL,
	`source_url` text NOT NULL,
	`target_url` text NOT NULL,
	`anchor` text,
	`dofollow` integer NOT NULL,
	`is_broken` integer DEFAULT false NOT NULL,
	`spam_score` integer,
	`provider_first_seen` text,
	`provider_last_seen` text,
	`first_seen_run_id` text,
	`last_seen_run_id` text,
	`lost_run_id` text,
	`in_sample` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`domain_id`) REFERENCES `monitored_backlink_domains`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitored_backlinks_project_link_unique` ON `monitored_backlinks` (`project_id`,`source_url`,`target_url`);--> statement-breakpoint
CREATE INDEX `monitored_backlinks_domain_idx` ON `monitored_backlinks` (`domain_id`);--> statement-breakpoint
CREATE TABLE `monitoring_health_scores` (
	`project_id` text NOT NULL,
	`day` text NOT NULL,
	`score` integer NOT NULL,
	`technical` integer,
	`rankings` integer,
	`traffic` integer,
	`backlinks` integer,
	`performance` integer,
	`ai_visibility` integer,
	`cap_incident_id` text,
	PRIMARY KEY(`project_id`, `day`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `monitoring_notification_incidents` (
	`notification_id` text NOT NULL,
	`incident_id` text NOT NULL,
	PRIMARY KEY(`notification_id`, `incident_id`),
	FOREIGN KEY (`notification_id`) REFERENCES `monitoring_notifications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`incident_id`) REFERENCES `alert_incidents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `monitoring_notification_incidents_incident_idx` ON `monitoring_notification_incidents` (`incident_id`);--> statement-breakpoint
CREATE TABLE `monitoring_notification_preferences` (
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`in_app` text DEFAULT 'all' NOT NULL,
	`email` text DEFAULT 'critical' NOT NULL,
	`weekly_digest` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`organization_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `monitoring_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`run_id` text,
	`group_key` text NOT NULL,
	`created_at` text NOT NULL,
	`read_at` text,
	`emailed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitoring_notifications_group_unique` ON `monitoring_notifications` (`user_id`,`group_key`,`kind`);--> statement-breakpoint
CREATE INDEX `monitoring_notifications_user_created_idx` ON `monitoring_notifications` (`user_id`,`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `monitoring_notifications_created_idx` ON `monitoring_notifications` (`created_at`);--> statement-breakpoint
CREATE TABLE `monitoring_profiles` (
	`project_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`baseline_window_days` integer DEFAULT 28 NOT NULL,
	`monthly_credit_limit` integer,
	`preset` text NOT NULL,
	`grace_until` text,
	`previous_rank_interval` text,
	`previous_ai_interval` text,
	`enabled_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `monitoring_subscriptions` (
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`project_id`, `user_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `monitoring_subscriptions_user_idx` ON `monitoring_subscriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `project_responsible_members` (
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`project_id`, `user_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_responsible_members_user_idx` ON `project_responsible_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `threshold_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`area` text NOT NULL,
	`severity` text NOT NULL,
	`metric` text NOT NULL,
	`scope_type` text NOT NULL,
	`comparison` text NOT NULL,
	`operator` text NOT NULL,
	`window_days` integer,
	`threshold_value` real NOT NULL,
	`minimum_sample` real,
	`cooldown_hours` integer NOT NULL,
	`preset_value` real,
	`enabled` integer DEFAULT true NOT NULL,
	`muted_until` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `threshold_rules_project_kind_unique` ON `threshold_rules` (`project_id`,`kind`,`severity`,`metric`);