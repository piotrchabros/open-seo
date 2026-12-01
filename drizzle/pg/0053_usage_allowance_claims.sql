CREATE TABLE "usage_allowance_claims" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"allowance" text NOT NULL,
	"period" text NOT NULL,
	"slot" integer NOT NULL,
	"subject_id" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "usage_allowance_claims" ADD CONSTRAINT "usage_allowance_claims_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "usage_allowance_claims_slot_idx" ON "usage_allowance_claims" USING btree ("organization_id","allowance","period","slot");