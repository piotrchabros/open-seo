CREATE TABLE `usage_allowance_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`allowance` text NOT NULL,
	`period` text NOT NULL,
	`slot` integer NOT NULL,
	`subject_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_allowance_claims_slot_idx` ON `usage_allowance_claims` (`organization_id`,`allowance`,`period`,`slot`);