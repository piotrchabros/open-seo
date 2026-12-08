import { env } from "cloudflare:workers";
import { AppError } from "@/server/lib/errors";
import { sha256Hex } from "@/server/lib/audit/ids";
import { discoverSitemapEntries } from "@/server/lib/audit/discovery";
import {
  normalizeAndValidateStartUrl,
  resolveStartUrlRedirects,
} from "@/server/lib/audit/url-policy";
import { startGrowthJob } from "@/server/workflows/growthJobs";
import { BOT_HITS_PATH, type TrafficMethod } from "@/shared/traffic";
import { TrafficAggregatesRepository } from "../repositories/TrafficAggregatesRepository";
import { TrafficRepository } from "../repositories/TrafficRepository";
import { getAiReferralOverview } from "./trafficGa4";
import { getLogs } from "./trafficLogs";
import { buildTrafficSnippets } from "./trafficSnippets";
import {
  DAY_MS,
  addDays,
  dayString,
  getAiTraffic,
  getOverview,
  getSeoCrawlers,
  loadProject,
  requireSite,
  type ProjectScope,
} from "./trafficViews";

export type { TrafficCrawlHealth } from "./trafficViews";

const RETENTION_DAYS = 30;
const SITEMAP_MAX_URLS = 10_000;
// Each site syncs in its own GrowthJobWorkflow instance; the cron only starts them.
const SITEMAP_SYNC_MAX_STARTS = 500;
const RECENT_DAYS = 7;
const PERIOD_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;

function setupParts(appOrigin: string) {
  const ingestUrl = `${appOrigin}${BOT_HITS_PATH}`;
  return { ingestUrl, snippets: buildTrafficSnippets(ingestUrl) };
}

async function issueToken(
  projectId: string,
  method: TrafficMethod,
  existing: boolean,
) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const encoded = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const token = `osb_${encoded}`;
  const tokenHash = await sha256Hex(token);
  const hint = token.slice(-4);
  if (existing) {
    await TrafficRepository.updateToken(projectId, tokenHash, hint);
  } else {
    await TrafficRepository.upsertSite({
      projectId,
      method,
      tokenHash,
      tokenHint: hint,
    });
  }
  return { token, hint };
}

// ---- setup ----------------------------------------------------------------

async function getSetup(scope: ProjectScope, appOrigin: string) {
  await loadProject(scope);
  const site = await TrafficRepository.getSiteByProject(scope.projectId);
  const parts = setupParts(appOrigin);
  if (!site) return { connected: false as const, ...parts };
  return {
    connected: true as const,
    method: site.method,
    hint: site.tokenHint,
    lastHitAt: site.lastHitAt,
    createdAt: site.createdAt,
    sitemapUrl: site.sitemapUrl,
    sitemapSyncedAt: site.sitemapSyncedAt,
    ...parts,
  };
}

async function connect(
  scope: ProjectScope,
  method: TrafficMethod,
  appOrigin: string,
) {
  const project = await loadProject(scope);
  if (!project.domain) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Add the project's website before connecting traffic.",
    );
  }
  const { token, hint } = await issueToken(scope.projectId, method, false);
  return { token, hint, method, ...setupParts(appOrigin) };
}

async function rotateToken(scope: ProjectScope, appOrigin: string) {
  const site = await requireSite(scope);
  const { token, hint } = await issueToken(scope.projectId, site.method, true);
  return { token, hint, method: site.method, ...setupParts(appOrigin) };
}

async function disconnect(scope: ProjectScope) {
  await loadProject(scope);
  await TrafficRepository.deleteSite(scope.projectId);
  return { disconnected: true as const };
}

// ---- sitemap --------------------------------------------------------------

async function fetchAndStoreSitemap(
  site: { id: string },
  domain: string,
  sitemapUrl: string | null,
) {
  let origin: string;
  let normalizedSitemap: string | undefined;
  if (sitemapUrl) {
    normalizedSitemap = await normalizeAndValidateStartUrl(sitemapUrl);
    origin = new URL(normalizedSitemap).origin;
  } else {
    const start = await normalizeAndValidateStartUrl(domain);
    origin = new URL((await resolveStartUrlRedirects(start)).url).origin;
  }
  const { entries: found } = await discoverSitemapEntries(origin, {
    sitemapUrl: normalizedSitemap,
    maxUrls: SITEMAP_MAX_URLS,
  });
  const byPath = new Map<
    string,
    { path: string; source: string; lastmod: string | null }
  >();
  for (const entry of found) {
    const path = new URL(entry.url).pathname;
    if (!byPath.has(path)) {
      byPath.set(path, { path, source: entry.source, lastmod: entry.lastmod });
    }
  }
  const syncedAt = new Date().toISOString();
  await TrafficRepository.replaceSitemap(site.id, {
    sitemapUrl: normalizedSitemap ?? null,
    syncedAt,
    entries: [...byPath.values()],
  });
  return { urls: byPath.size, syncedAt };
}

async function syncSitemap(
  scope: ProjectScope,
  input: { sitemapUrl?: string },
) {
  const project = await loadProject(scope);
  const site = await requireSite(scope);
  if (!project.domain) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Add the project's website before syncing a sitemap.",
    );
  }
  return fetchAndStoreSitemap(
    site,
    project.domain,
    input.sitemapUrl ?? site.sitemapUrl,
  );
}

async function removeSitemap(scope: ProjectScope) {
  const site = await requireSite(scope);
  await TrafficRepository.clearSitemap(site.id);
  return { removed: true as const };
}

async function getSitemapCoverage(
  scope: ProjectScope,
  input: {
    status?: "recent" | "stale" | "never";
    bot?: string;
    period?: "7d" | "30d" | "90d" | "all";
    q?: string;
  },
) {
  const site = await requireSite(scope);
  const today = dayString(new Date());
  const periodDays =
    input.period && input.period !== "all" ? PERIOD_DAYS[input.period] : null;
  const [entries, visits] = await Promise.all([
    TrafficRepository.listSitemapUrls(site.id),
    TrafficAggregatesRepository.lastVisitByPathAndBot(site.id, {
      sinceDay: periodDays ? addDays(today, -periodDays) : null,
      botIds: input.bot ? [input.bot] : undefined,
    }),
  ]);

  const latest = new Map<string, { lastVisit: string; lastBot: string }>();
  for (const v of visits) {
    const seen = latest.get(v.path);
    if (!seen || v.lastDay > seen.lastVisit) {
      latest.set(v.path, { lastVisit: v.lastDay, lastBot: v.botId });
    }
  }

  const recentSince = addDays(today, -RECENT_DAYS);
  const all = entries.map((e) => {
    const seen = latest.get(e.path);
    const status: "recent" | "stale" | "never" = !seen
      ? "never"
      : seen.lastVisit >= recentSince
        ? "recent"
        : "stale";
    return {
      ...e,
      lastVisit: seen?.lastVisit ?? null,
      lastBot: seen?.lastBot ?? null,
      status,
    };
  });

  const q = input.q?.trim().toLowerCase();
  return {
    sitemapUrl: site.sitemapUrl,
    syncedAt: site.sitemapSyncedAt,
    totals: {
      total: all.length,
      recent: all.filter((r) => r.status === "recent").length,
      stale: all.filter((r) => r.status === "stale").length,
      never: all.filter((r) => r.status === "never").length,
    },
    rows: all.filter(
      (r) =>
        (!input.status || r.status === input.status) &&
        (!q || r.path.toLowerCase().includes(q)),
    ),
  };
}

// ---- maintenance ----------------------------------------------------------

async function purgeOldHits() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * DAY_MS).toISOString();
  await TrafficRepository.purgeHitsOlderThan(cutoff);
}

async function syncDueSitemaps() {
  const today = dayString(new Date());
  const due = await TrafficRepository.listSitesDueForSitemapSync(
    `${today}T00:00:00.000Z`,
    SITEMAP_SYNC_MAX_STARTS,
  );
  for (const site of due) {
    try {
      await startGrowthJob(env, {
        kind: "sitemapSync",
        projectId: site.projectId,
        organizationId: site.organizationId,
        subjectId: `sitemap-sync-${site.projectId}-${today}`,
      });
    } catch (error) {
      // The engine refused (or today's job already exists): stop; the rest stay due tomorrow.
      console.error("traffic.sitemap_sync_start_failed", site.projectId, error);
      break;
    }
  }
}

export const TrafficService = {
  getSetup,
  connect,
  rotateToken,
  disconnect,
  getAiReferralOverview,
  getOverview,
  getAiTraffic,
  getSeoCrawlers,
  getLogs,
  syncSitemap,
  removeSitemap,
  getSitemapCoverage,
  purgeOldHits,
  syncDueSitemaps,
};
