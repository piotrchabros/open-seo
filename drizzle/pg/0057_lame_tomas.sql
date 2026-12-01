CREATE TABLE "ai_prompt_classifications" (
	"prompt_id" text PRIMARY KEY NOT NULL,
	"priority" integer NOT NULL,
	"priority_source" text NOT NULL,
	"health" text NOT NULL,
	"health_factor" text,
	"fit" text NOT NULL,
	"funnel_stage" text NOT NULL,
	"funnel_source" text NOT NULL,
	"model" text,
	"classified_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_prompt_classifications" ADD CONSTRAINT "ai_prompt_classifications_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE cascade ON UPDATE no action;