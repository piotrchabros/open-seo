CREATE TABLE `project_profile_links` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_profile_links_project_url_idx` ON `project_profile_links` (`project_id`,`url`);--> statement-breakpoint
CREATE TABLE `project_profiles` (
	`project_id` text PRIMARY KEY NOT NULL,
	`legal_name` text,
	`logo_url` text,
	`street` text,
	`locality` text,
	`region` text,
	`postal_code` text,
	`country_code` text,
	`phone` text,
	`email` text,
	`founding_date` text,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `schema_check_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`check_id` text NOT NULL,
	`url` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	FOREIGN KEY (`check_id`) REFERENCES `schema_checks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `schema_check_pages_check_idx` ON `schema_check_pages` (`check_id`);--> statement-breakpoint
CREATE TABLE `schema_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`mode` text NOT NULL,
	`root_url` text NOT NULL,
	`domain` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `schema_checks_project_created_idx` ON `schema_checks` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `schema_page_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`type` text NOT NULL,
	`property` text,
	`severity` text NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `schema_check_pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `schema_page_types` (
	`page_id` text NOT NULL,
	`type` text NOT NULL,
	PRIMARY KEY(`page_id`, `type`),
	FOREIGN KEY (`page_id`) REFERENCES `schema_check_pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `schema_recommendations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`domain` text NOT NULL,
	`schema_type` text NOT NULL,
	`scope` text NOT NULL,
	`page_url` text,
	`stage` text DEFAULT 'generate' NOT NULL,
	`priority` integer NOT NULL,
	`reason_key` text NOT NULL,
	`source_check_id` text NOT NULL,
	`generated_markup` text,
	`deployed_at` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_check_id`) REFERENCES `schema_checks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `schema_recommendations_project_domain_idx` ON `schema_recommendations` (`project_id`,`domain`);--> statement-breakpoint
CREATE UNIQUE INDEX `schema_recommendations_open_idx` ON `schema_recommendations` (`project_id`,`domain`,`schema_type`,(CASE WHEN "page_url" IS NULL THEN '' ELSE "page_url" END)) WHERE "schema_recommendations"."stage" NOT IN ('resolved', 'dismissed');