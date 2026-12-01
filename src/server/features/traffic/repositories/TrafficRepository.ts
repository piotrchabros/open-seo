import { and, asc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  botHitDaily,
  botHits,
  projects,
  trafficSitemapUrls,
  trafficSites,
} from "@/db/schema";
import type { TrafficMethod } from "@/shared/traffic";

export type BotHitInsert = {
  botId: string;
  verified: boolean;
  ts: string;
  path: string;
  status: number;
  redirectTo: string | null;
  responseMs: number | null;
};

export type BotHitDailyDelta = {
  day: string;
  botId: string;
  verified: boolean;
  path: string;
  statusClass: number;
  hits: number;
  totalMs: number;
  msSamples: number;
};

/** Inclusive YYYY-MM-DD bounds. */
export type DayRange = { from: string; to: string };

// One row per statement keeps each under D1's bound-parameter cap.
const BATCH_SIZE = 100;

async function getSiteByProject(projectId: string) {
  const [site] = await db
    .select()
    .from(trafficSites)
    .where(eq(trafficSites.projectId, projectId))
    .limit(1);
  return site ?? null;
}

async function getSiteByTokenHash(tokenHash: string) {
  const [row] = await db
    .select({
      id: trafficSites.id,
      projectId: trafficSites.projectId,
      domain: projects.domain,
    })
    .from(trafficSites)
    .innerJoin(projects, eq(projects.id, trafficSites.projectId))
    .where(eq(trafficSites.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

async function upsertSite(input: {
  projectId: string;
  method: TrafficMethod;
  tokenHash: string;
  tokenHint: string;
}) {
  const { projectId, method, tokenHash, tokenHint } = input;
  await db
    .insert(trafficSites)
    .values({
      id: crypto.randomUUID(),
      projectId,
      method,
      tokenHash,
      tokenHint,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: trafficSites.projectId,
      set: { method, tokenHash, tokenHint },
    });
}

async function updateToken(
  projectId: string,
  tokenHash: string,
  tokenHint: string,
) {
  await db
    .update(trafficSites)
    .set({ tokenHash, tokenHint })
    .where(eq(trafficSites.projectId, projectId));
}

async function deleteSite(projectId: string) {
  await db.delete(trafficSites).where(eq(trafficSites.projectId, projectId));
}

async function setLastHitAt(siteId: string, at: string) {
  await db
    .update(trafficSites)
    .set({ lastHitAt: at })
    .where(eq(trafficSites.id, siteId));
}

async function insertHits(siteId: string, hits: BotHitInsert[]) {
  for (const rows of chunk(hits, BATCH_SIZE)) {
    await runBatch((tx) =>
      rows.map((hit) =>
        tx.insert(botHits).values({
          id: crypto.randomUUID(),
          siteId,
          ts: hit.ts,
          botId: hit.botId,
          verified: hit.verified,
          path: hit.path,
          status: hit.status,
          redirectTo: hit.redirectTo,
          responseMs: hit.responseMs,
        }),
      ),
    );
  }
}

/** Adds each delta onto its (site, day, bot, verified, path, class) row. */
async function upsertDaily(siteId: string, deltas: BotHitDailyDelta[]) {
  for (const rows of chunk(deltas, BATCH_SIZE)) {
    await runBatch((tx) =>
      rows.map((row) =>
        tx
          .insert(botHitDaily)
          .values({ siteId, ...row })
          .onConflictDoUpdate({
            target: [
              botHitDaily.siteId,
              botHitDaily.day,
              botHitDaily.botId,
              botHitDaily.verified,
              botHitDaily.path,
              botHitDaily.statusClass,
            ],
            set: {
              hits: sql`${botHitDaily.hits} + excluded.hits`,
              totalMs: sql`${botHitDaily.totalMs} + excluded.total_ms`,
              msSamples: sql`${botHitDaily.msSamples} + excluded.ms_samples`,
            },
          }),
      ),
    );
  }
}

// D1 binds at most 100 parameters per statement: 5 per row.
const SITEMAP_ROWS_PER_INSERT = 19;

async function replaceSitemap(
  siteId: string,
  input: {
    sitemapUrl: string | null;
    syncedAt: string;
    entries: { path: string; source: string; lastmod: string | null }[];
  },
) {
  const { sitemapUrl, syncedAt, entries } = input;
  // One batch keeps the swap atomic: a failure never leaves a partial sitemap.
  await runBatch((tx) => [
    tx.delete(trafficSitemapUrls).where(eq(trafficSitemapUrls.siteId, siteId)),
    ...chunk(entries, SITEMAP_ROWS_PER_INSERT).map((rows) =>
      tx
        .insert(trafficSitemapUrls)
        .values(rows.map((entry) => ({ siteId, syncedAt, ...entry }))),
    ),
    tx
      .update(trafficSites)
      .set({ sitemapUrl, sitemapSyncedAt: syncedAt })
      .where(eq(trafficSites.id, siteId)),
  ]);
}

async function clearSitemap(siteId: string) {
  await runBatch((tx) => [
    tx.delete(trafficSitemapUrls).where(eq(trafficSitemapUrls.siteId, siteId)),
    tx
      .update(trafficSites)
      .set({ sitemapUrl: null, sitemapSyncedAt: null })
      .where(eq(trafficSites.id, siteId)),
  ]);
}

async function listSitemapUrls(siteId: string) {
  return db
    .select({
      path: trafficSitemapUrls.path,
      source: trafficSitemapUrls.source,
      lastmod: trafficSitemapUrls.lastmod,
    })
    .from(trafficSitemapUrls)
    .where(eq(trafficSitemapUrls.siteId, siteId));
}

async function listSitesDueForSitemapSync(beforeIso: string, limit: number) {
  return db
    .select({
      projectId: trafficSites.projectId,
      organizationId: projects.organizationId,
    })
    .from(trafficSites)
    .innerJoin(projects, eq(projects.id, trafficSites.projectId))
    .where(
      and(
        isNotNull(projects.domain),
        isNull(projects.archivedAt),
        isNotNull(trafficSites.sitemapSyncedAt),
        lt(trafficSites.sitemapSyncedAt, beforeIso),
      ),
    )
    .orderBy(asc(trafficSites.sitemapSyncedAt))
    .limit(limit);
}

/** Global retention sweep: the one deliberate exception to per-site scoping. */
async function purgeHitsOlderThan(cutoffIso: string) {
  await db.delete(botHits).where(lt(botHits.ts, cutoffIso));
}

/** @public */
export const TrafficRepository = {
  getSiteByProject,
  getSiteByTokenHash,
  upsertSite,
  updateToken,
  deleteSite,
  setLastHitAt,
  insertHits,
  upsertDaily,
  replaceSitemap,
  clearSitemap,
  listSitemapUrls,
  listSitesDueForSitemapSync,
  purgeHitsOlderThan,
};
