CREATE TABLE `ai_prompt_classifications` (
	`prompt_id` text PRIMARY KEY NOT NULL,
	`priority` integer NOT NULL,
	`priority_source` text NOT NULL,
	`health` text NOT NULL,
	`health_factor` text,
	`fit` text NOT NULL,
	`funnel_stage` text NOT NULL,
	`funnel_source` text NOT NULL,
	`model` text,
	`classified_at` text NOT NULL,
	FOREIGN KEY (`prompt_id`) REFERENCES `ai_prompts`(`id`) ON UPDATE no action ON DELETE cascade
);
