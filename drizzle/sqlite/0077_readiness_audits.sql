CREATE TABLE `readiness_audits` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`url_count` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	`duration_ms` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `readiness_audits_project_created_idx` ON `readiness_audits` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `readiness_checks` (
	`result_id` text NOT NULL,
	`check` text NOT NULL,
	`outcome` text NOT NULL,
	`detail` text,
	PRIMARY KEY(`result_id`, `check`),
	FOREIGN KEY (`result_id`) REFERENCES `readiness_results`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `readiness_results` (
	`id` text PRIMARY KEY NOT NULL,
	`audit_id` text NOT NULL,
	`url` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`error` text,
	`reading_age` real,
	`question_ratio` integer,
	`passed` integer,
	`applicable` integer,
	FOREIGN KEY (`audit_id`) REFERENCES `readiness_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `readiness_results_audit_url_idx` ON `readiness_results` (`audit_id`,`url`);