CREATE TABLE "bot_hit_daily" (
	"site_id" text NOT NULL,
	"day" text NOT NULL,
	"bot_id" text NOT NULL,
	"verified" boolean NOT NULL,
	"path" text NOT NULL,
	"status_class" integer NOT NULL,
	"hits" integer NOT NULL,
	"total_ms" integer NOT NULL,
	"ms_samples" integer NOT NULL,
	CONSTRAINT "bot_hit_daily_site_id_day_bot_id_verified_path_status_class_pk" PRIMARY KEY("site_id","day","bot_id","verified","path","status_class")
);
--> statement-breakpoint
CREATE TABLE "bot_hits" (
	"id" text PRIMARY KEY NOT NULL,
	"site_id" text NOT NULL,
	"ts" text NOT NULL,
	"bot_id" text NOT NULL,
	"verified" boolean NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"redirect_to" text,
	"response_ms" integer
);
--> statement-breakpoint
CREATE TABLE "traffic_sitemap_urls" (
	"site_id" text NOT NULL,
	"path" text NOT NULL,
	"source" text NOT NULL,
	"lastmod" text,
	"synced_at" text NOT NULL,
	CONSTRAINT "traffic_sitemap_urls_site_id_path_pk" PRIMARY KEY("site_id","path")
);
--> statement-breakpoint
CREATE TABLE "traffic_sites" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"method" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_hint" text NOT NULL,
	"last_hit_at" text,
	"sitemap_url" text,
	"sitemap_synced_at" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bot_hit_daily" ADD CONSTRAINT "bot_hit_daily_site_id_traffic_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."traffic_sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_hits" ADD CONSTRAINT "bot_hits_site_id_traffic_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."traffic_sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traffic_sitemap_urls" ADD CONSTRAINT "traffic_sitemap_urls_site_id_traffic_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."traffic_sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traffic_sites" ADD CONSTRAINT "traffic_sites_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_hits_site_ts_idx" ON "bot_hits" USING btree ("site_id","ts");--> statement-breakpoint
CREATE UNIQUE INDEX "traffic_sites_project_idx" ON "traffic_sites" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "traffic_sites_token_hash_idx" ON "traffic_sites" USING btree ("token_hash");