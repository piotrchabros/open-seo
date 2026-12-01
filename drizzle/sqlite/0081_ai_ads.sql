CREATE TABLE `ai_sponsored_placements` (
	`id` text PRIMARY KEY NOT NULL,
	`observation_id` text NOT NULL,
	`advertiser_domain` text NOT NULL,
	`advertiser_name` text,
	`title` text,
	`url` text,
	`kind` text NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`observation_id`) REFERENCES `ai_observations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_sponsored_placements_observation_idx` ON `ai_sponsored_placements` (`observation_id`);--> statement-breakpoint
ALTER TABLE `ai_observations` ADD `ads_collected` integer;--> statement-breakpoint
ALTER TABLE `ai_trackers` ADD `track_ads` integer DEFAULT false NOT NULL;