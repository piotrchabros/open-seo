CREATE TABLE `report_crm_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`report_id` text NOT NULL,
	`via` text NOT NULL,
	`target_url` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`crm_document_id` text NOT NULL,
	`crm_url` text NOT NULL,
	`version` integer NOT NULL,
	`pdf_status` text NOT NULL,
	`pdf_url` text,
	`created_by_user_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `report_crm_deliveries_report_idx` ON `report_crm_deliveries` (`project_id`,`report_id`,`created_at`);