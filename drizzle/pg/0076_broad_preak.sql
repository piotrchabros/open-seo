CREATE TABLE "growth_action_baselines" (
	"id" text PRIMARY KEY NOT NULL,
	"action_id" text NOT NULL,
	"done_at" text NOT NULL,
	"search_finalized_at" text,
	"superseded_at" text
);
--> statement-breakpoint
CREATE TABLE "growth_action_measurements" (
	"id" text PRIMARY KEY NOT NULL,
	"baseline_id" text NOT NULL,
	"target_id" text,
	"target_key" text NOT NULL,
	"target_label" text NOT NULL,
	"weeks" integer NOT NULL,
	"metric" text NOT NULL,
	"before_from" text NOT NULL,
	"before_to" text NOT NULL,
	"after_from" text NOT NULL,
	"after_to" text NOT NULL,
	"before_value" real,
	"before_sample" integer,
	"after_value" real,
	"after_sample" integer,
	"status" text NOT NULL,
	"reason" text,
	"due_at" text NOT NULL,
	"measured_at" text
);
--> statement-breakpoint
ALTER TABLE "growth_action_baselines" ADD CONSTRAINT "growth_action_baselines_action_id_growth_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."growth_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_measurements" ADD CONSTRAINT "growth_action_measurements_baseline_id_growth_action_baselines_id_fk" FOREIGN KEY ("baseline_id") REFERENCES "public"."growth_action_baselines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_action_measurements" ADD CONSTRAINT "growth_action_measurements_target_id_growth_action_targets_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."growth_action_targets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_action_baselines_action_done_idx" ON "growth_action_baselines" USING btree ("action_id","done_at");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_action_measurements_baseline_key_idx" ON "growth_action_measurements" USING btree ("baseline_id","weeks","metric","target_key");--> statement-breakpoint
CREATE INDEX "growth_action_measurements_status_due_idx" ON "growth_action_measurements" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "growth_action_measurements_target_idx" ON "growth_action_measurements" USING btree ("target_id");