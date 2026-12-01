CREATE TABLE `ai_match_assessments` (
	`match_id` text PRIMARY KEY NOT NULL,
	`sentiment` text NOT NULL,
	`citation_quality` text NOT NULL,
	`model` text NOT NULL,
	`assessed_at` text NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `ai_matches`(`id`) ON UPDATE no action ON DELETE cascade
);
