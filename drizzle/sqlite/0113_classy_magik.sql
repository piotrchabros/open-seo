CREATE TABLE `website_audit_anchors` (
	`website_audit_id` text NOT NULL,
	`rank` integer NOT NULL,
	`anchor` text NOT NULL,
	`domains` integer NOT NULL,
	`dofollow_domains` integer NOT NULL,
	PRIMARY KEY(`website_audit_id`, `rank`),
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `website_audit_referring_domains` (
	`website_audit_id` text NOT NULL,
	`domain` text NOT NULL,
	`rank` integer NOT NULL,
	`backlinks` integer,
	`domain_rank` integer,
	`spam_score` integer,
	`first_seen` text,
	PRIMARY KEY(`website_audit_id`, `domain`),
	FOREIGN KEY (`website_audit_id`) REFERENCES `website_audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `audit_pages` ADD `inbound_link_count` integer;--> statement-breakpoint
ALTER TABLE `website_audit_competitors` ADD `backlinks` integer;--> statement-breakpoint
ALTER TABLE `website_audit_competitors` ADD `referring_domains` integer;--> statement-breakpoint
ALTER TABLE `website_audit_competitors` ADD `backlink_rank` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `referring_pages` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `broken_backlinks` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `backlinks_spam_score` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `referring_domains_year_ago` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `new_referring_domains_year` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `lost_referring_domains_year` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `backlink_sample_domains` integer;--> statement-breakpoint
ALTER TABLE `website_audits` ADD `backlink_sample_dofollow` integer;