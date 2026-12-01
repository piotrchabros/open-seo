CREATE TABLE `bot_hit_daily` (
	`site_id` text NOT NULL,
	`day` text NOT NULL,
	`bot_id` text NOT NULL,
	`verified` integer NOT NULL,
	`path` text NOT NULL,
	`status_class` integer NOT NULL,
	`hits` integer NOT NULL,
	`total_ms` integer NOT NULL,
	`ms_samples` integer NOT NULL,
	PRIMARY KEY(`site_id`, `day`, `bot_id`, `verified`, `path`, `status_class`),
	FOREIGN KEY (`site_id`) REFERENCES `traffic_sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `bot_hits` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`ts` text NOT NULL,
	`bot_id` text NOT NULL,
	`verified` integer NOT NULL,
	`path` text NOT NULL,
	`status` integer NOT NULL,
	`redirect_to` text,
	`response_ms` integer,
	FOREIGN KEY (`site_id`) REFERENCES `traffic_sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bot_hits_site_ts_idx` ON `bot_hits` (`site_id`,`ts`);--> statement-breakpoint
CREATE TABLE `traffic_sitemap_urls` (
	`site_id` text NOT NULL,
	`path` text NOT NULL,
	`source` text NOT NULL,
	`lastmod` text,
	`synced_at` text NOT NULL,
	PRIMARY KEY(`site_id`, `path`),
	FOREIGN KEY (`site_id`) REFERENCES `traffic_sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `traffic_sites` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`method` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_hint` text NOT NULL,
	`last_hit_at` text,
	`sitemap_url` text,
	`sitemap_synced_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_sites_project_idx` ON `traffic_sites` (`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_sites_token_hash_idx` ON `traffic_sites` (`token_hash`);