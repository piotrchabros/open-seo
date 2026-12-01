CREATE TABLE "ai_match_assessments" (
	"match_id" text PRIMARY KEY NOT NULL,
	"sentiment" text NOT NULL,
	"citation_quality" text NOT NULL,
	"model" text NOT NULL,
	"assessed_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_match_assessments" ADD CONSTRAINT "ai_match_assessments_match_id_ai_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."ai_matches"("id") ON DELETE cascade ON UPDATE no action;