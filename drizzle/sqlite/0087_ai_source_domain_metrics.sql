CREATE TABLE `ai_source_domain_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`domain` text NOT NULL,
	`monthly_visits` integer,
	`domain_rating` integer,
	`fetched_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_source_domain_metrics_project_domain_idx` ON `ai_source_domain_metrics` (`project_id`,`domain`);