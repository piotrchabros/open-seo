import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { TRAFFIC_METHODS } from "@/shared/traffic";
import { projects } from "./app.schema";

// AI-bot traffic: one site per project, raw hits (pruned) and daily rollups.
export const trafficSites = sqliteTable(
  "traffic_sites",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    method: text("method", { enum: TRAFFIC_METHODS }).notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenHint: text("token_hint").notNull(),
    lastHitAt: text("last_hit_at"),
    sitemapUrl: text("sitemap_url"),
    sitemapSyncedAt: text("sitemap_synced_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("traffic_sites_project_idx").on(t.projectId),
    uniqueIndex("traffic_sites_token_hash_idx").on(t.tokenHash),
  ],
);

export const botHits = sqliteTable(
  "bot_hits",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => trafficSites.id, { onDelete: "cascade" }),
    ts: text("ts").notNull(),
    botId: text("bot_id").notNull(),
    verified: integer("verified", { mode: "boolean" }).notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    redirectTo: text("redirect_to"),
    responseMs: integer("response_ms"),
  },
  (t) => [index("bot_hits_site_ts_idx").on(t.siteId, t.ts)],
);

export const botHitDaily = sqliteTable(
  "bot_hit_daily",
  {
    siteId: text("site_id")
      .notNull()
      .references(() => trafficSites.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD, UTC
    botId: text("bot_id").notNull(),
    verified: integer("verified", { mode: "boolean" }).notNull(),
    path: text("path").notNull(),
    statusClass: integer("status_class").notNull(), // 2..5
    hits: integer("hits").notNull(),
    totalMs: integer("total_ms").notNull(),
    msSamples: integer("ms_samples").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.siteId, t.day, t.botId, t.verified, t.path, t.statusClass],
    }),
  ],
);

export const trafficSitemapUrls = sqliteTable(
  "traffic_sitemap_urls",
  {
    siteId: text("site_id")
      .notNull()
      .references(() => trafficSites.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    source: text("source").notNull(),
    lastmod: text("lastmod"),
    syncedAt: text("synced_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.path] })],
);
