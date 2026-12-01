CREATE TABLE "ai_sponsored_placements" (
	"id" text PRIMARY KEY NOT NULL,
	"observation_id" text NOT NULL,
	"advertiser_domain" text NOT NULL,
	"advertiser_name" text,
	"title" text,
	"url" text,
	"kind" text NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_observations" ADD COLUMN "ads_collected" boolean;--> statement-breakpoint
ALTER TABLE "ai_trackers" ADD COLUMN "track_ads" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_sponsored_placements" ADD CONSTRAINT "ai_sponsored_placements_observation_id_ai_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."ai_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_sponsored_placements_observation_idx" ON "ai_sponsored_placements" USING btree ("observation_id");