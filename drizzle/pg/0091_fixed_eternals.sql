CREATE TABLE "website_audit_anchors" (
	"website_audit_id" text NOT NULL,
	"rank" integer NOT NULL,
	"anchor" text NOT NULL,
	"domains" integer NOT NULL,
	"dofollow_domains" integer NOT NULL,
	CONSTRAINT "website_audit_anchors_website_audit_id_rank_pk" PRIMARY KEY("website_audit_id","rank")
);
--> statement-breakpoint
CREATE TABLE "website_audit_referring_domains" (
	"website_audit_id" text NOT NULL,
	"domain" text NOT NULL,
	"rank" integer NOT NULL,
	"backlinks" integer,
	"domain_rank" integer,
	"spam_score" integer,
	"first_seen" text,
	CONSTRAINT "website_audit_referring_domains_website_audit_id_domain_pk" PRIMARY KEY("website_audit_id","domain")
);
--> statement-breakpoint
ALTER TABLE "audit_pages" ADD COLUMN "inbound_link_count" integer;--> statement-breakpoint
ALTER TABLE "website_audit_competitors" ADD COLUMN "backlinks" integer;--> statement-breakpoint
ALTER TABLE "website_audit_competitors" ADD COLUMN "referring_domains" integer;--> statement-breakpoint
ALTER TABLE "website_audit_competitors" ADD COLUMN "backlink_rank" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "referring_pages" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "broken_backlinks" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "backlinks_spam_score" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "referring_domains_year_ago" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "new_referring_domains_year" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "lost_referring_domains_year" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "backlink_sample_domains" integer;--> statement-breakpoint
ALTER TABLE "website_audits" ADD COLUMN "backlink_sample_dofollow" integer;--> statement-breakpoint
ALTER TABLE "website_audit_anchors" ADD CONSTRAINT "website_audit_anchors_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_audit_referring_domains" ADD CONSTRAINT "website_audit_referring_domains_website_audit_id_website_audits_id_fk" FOREIGN KEY ("website_audit_id") REFERENCES "public"."website_audits"("id") ON DELETE cascade ON UPDATE no action;