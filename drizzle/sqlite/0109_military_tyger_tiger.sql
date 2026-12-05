CREATE TABLE `website_audit_competitors` (
	`website_audit_id` text NOT NULL,
	`domain` text NOT NULL,
	`rank` integer NOT NULL,
	`avg_position` real,
	`shared_keywords` integer,
	`organic_keywords` integer,
	`top3` integer,
	`top10` integer,
	`top50` integer,
	PRIMARY KEY(`website_audit_id`, `domain`),
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `website_audit_errors` (
	`website_audit_id` text NOT NULL,
	`section` text NOT NULL,
	`message` text NOT NULL,
	PRIMARY KEY(`website_audit_id`, `section`),
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `website_audit_keywords` (
	`id` text PRIMARY KEY NOT NULL,
	`website_audit_id` text NOT NULL,
	`kind` text NOT NULL,
	`rank` integer NOT NULL,
	`seed` text,
	`keyword` text NOT NULL,
	`position` integer,
	`search_volume` integer,
	`difficulty` integer,
	`url` text,
	`etv` real,
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `website_audit_keywords_audit_kind_rank_idx` ON `website_audit_keywords` (`website_audit_id`,`kind`,`rank`);--> statement-breakpoint
CREATE TABLE `website_audit_plugins` (
	`website_audit_id` text NOT NULL,
	`slug` text NOT NULL,
	`version` text,
	`latest_version` text,
	`status` text NOT NULL,
	PRIMARY KEY(`website_audit_id`, `slug`),
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `website_audits` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url` text NOT NULL,
	`host` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`max_pages` integer NOT NULL,
	`site_audit_id` text,
	`readiness_audit_id` text,
	`ai_run_id` text,
	`brand_analysis_planned` integer DEFAULT false NOT NULL,
	`brand_analysis_run_id` text,
	`brand_analysis_error` text,
	`report_id` text,
	`estimated_cost_usd` real,
	`cap_usd` real,
	`organic_traffic` real,
	`organic_keywords` integer,
	`top3` integer,
	`top10` integer,
	`top50` integer,
	`ai_overview_cited_keywords` integer,
	`backlinks` integer,
	`referring_domains` integer,
	`backlink_rank` integer,
	`security_checked` integer DEFAULT false NOT NULL,
	`https_served` integer,
	`http_redirects_to_https` integer,
	`cert_not_after` text,
	`cert_error` text,
	`wordpress_detected` integer,
	`wp_version_on_site` text,
	`wp_version_exposed` integer,
	`wp_latest_version` text,
	`xmlrpc_enabled` integer,
	`debug_log_exposed` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`site_audit_id`) REFERENCES `audits`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`readiness_audit_id`) REFERENCES `readiness_audits`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`ai_run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`brand_analysis_run_id`) REFERENCES `brand_analysis_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `website_audits_project_created_idx` ON `website_audits` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `website_audits_site_audit_idx` ON `website_audits` (`site_audit_id`);--> statement-breakpoint
CREATE INDEX `website_audits_ai_run_idx` ON `website_audits` (`ai_run_id`);