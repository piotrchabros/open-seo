import { sort } from "remeda";
import robotsParser from "robots-parser";
import { discoverSitemapEntries } from "@/server/lib/audit/discovery";
import { analyzeHtml } from "@/server/lib/audit/page-analyzer";
import { canonicalUrlKey } from "@/server/lib/audit/url-utils";
import {
  fetchReadinessPage,
  fetchRobotsTxt,
} from "@/server/lib/readiness/fetchPage";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import type { Collector, SnapshotDraft } from "./types";

// Daily indexation check (research R3): every priority page plus a stable
// sample of up to 100 sitemap URLs, fetched directly. A page that times out
// or answers 5xx is fetched once more; a page that still cannot be reached
// is recorded as failed data, never as a server error.

const SAMPLE_SIZE = 100;
const BATCH = 25;
const MAX_SITEMAP_URLS = 20_000;
/** More failed pages than this share makes the project-level counts partial. */
const MAX_FAILED_SHARE = 0.2;
const ROBOTS_AGENTS = ["Googlebot", "*"];

type Checked =
  | { url: string; failed: true }
  | {
      url: string;
      failed: false;
      status: number;
      finalUrl: string;
      noindex: string | null;
      canonical: string | null;
      blocked: boolean;
    };

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** FNV-1a, so the sample stays the same from one day to the next. */
function stableHash(value: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const hasNoindex = (value: string | null) =>
  value !== null && /(^|[\s,:])(noindex|none)([\s,]|$)/i.test(value);

function noindexDirective(meta: string | null, header: string | null) {
  if (hasNoindex(meta)) return `${meta} (robots meta tag)`;
  if (hasNoindex(header)) return `${header} (X-Robots-Tag header)`;
  return null;
}

async function fetchWithRetry(url: string) {
  const first = await fetchReadinessPage(url);
  const retry =
    (!first.ok && first.status === null) ||
    (first.ok ? first.status : (first.status ?? 0)) >= 500;
  return retry ? fetchReadinessPage(url) : first;
}

async function checkPage(
  url: string,
  isBlocked: (url: string) => boolean,
): Promise<Checked> {
  const page = await fetchWithRetry(url);
  if (!page.ok) {
    if (page.status === null) return { url, failed: true };
    return {
      url,
      failed: false,
      status: page.status,
      finalUrl: url,
      noindex: null,
      canonical: null,
      blocked: isBlocked(url),
    };
  }
  const analysis = analyzeHtml(page.html, page.finalUrl, page.status, 0);
  let canonical: string | null = null;
  if (analysis.canonical) {
    try {
      const resolved = new URL(analysis.canonical, page.finalUrl).toString();
      if (canonicalUrlKey(resolved) !== canonicalUrlKey(page.finalUrl)) {
        canonical = resolved;
      }
    } catch {
      // An unparseable canonical is not a canonical pointing elsewhere.
    }
  }
  return {
    url,
    failed: false,
    status: page.status,
    finalUrl: page.finalUrl,
    noindex: noindexDirective(analysis.robotsMeta, page.xRobotsTag),
    canonical,
    blocked: isBlocked(page.finalUrl),
  };
}

export const collectIndexation: Collector = async (ctx) => {
  const host = ctx.domain
    ?.replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!host) {
    return {
      snapshots: [],
      quality: "failed",
      costs: [],
      errorMessage: "The project has no domain.",
    };
  }
  const origin = `https://${host}`;

  const [robotsText, sitemap, history] = await Promise.all([
    fetchRobotsTxt(origin),
    discoverSitemapEntries(origin, { maxUrls: MAX_SITEMAP_URLS }).catch(() => ({
      entries: [],
      incomplete: false,
    })),
    MonitoringRepository.completeHistory({
      projectId: ctx.projectId,
      metrics: ["sitemap_urls"],
      before: ctx.startedAt,
      sinceDays: 30,
      perScope: 1,
    }),
  ]);
  const robots = robotsText
    ? robotsParser(`${origin}/robots.txt`, robotsText)
    : null;
  const isBlocked = (url: string) =>
    robots !== null &&
    ROBOTS_AGENTS.some((agent) => robots.isAllowed(url, agent) === false);

  const pages = ctx.assets.flatMap((a) =>
    a.type === "page" && a.url ? [{ ...a, url: a.url }] : [],
  );
  const priorityUrls = new Set(pages.map((a) => a.url));
  const sample = sort(
    [...new Set(sitemap.entries.map((e) => e.url))].filter(
      (url) => !priorityUrls.has(url),
    ),
    (a, b) => stableHash(a) - stableHash(b),
  ).slice(0, SAMPLE_SIZE);

  const urls = [...priorityUrls, ...sample];
  const checked = new Map<string, Checked>();
  for (let i = 0; i < urls.length; i += BATCH) {
    const batch = await Promise.all(
      urls.slice(i, i + BATCH).map((url) => checkPage(url, isBlocked)),
    );
    for (const result of batch) checked.set(result.url, result);
  }

  const collectedAt = new Date().toISOString();
  const base = {
    assetId: null,
    textValue: null,
    previousValue: null,
    sampleSize: null,
    periodStart: null,
    periodEnd: null,
    source: "direct_fetch" as const,
    collectedAt,
  };
  const snapshots: SnapshotDraft[] = [];

  for (const asset of pages) {
    const result = checked.get(asset.url);
    if (!result) continue;
    const page = {
      ...base,
      scopeType: "page" as const,
      scopeKey: asset.id,
      assetId: asset.id,
    };
    if (result.failed) {
      snapshots.push({
        ...page,
        metric: "http_status",
        value: null,
        dataQuality: "failed",
      });
      continue;
    }
    const state = (metric: string, textValue: string | null) => ({
      ...page,
      metric,
      value: textValue === null ? 0 : 1,
      textValue,
      dataQuality: "complete" as const,
    });
    const finalHost = hostOf(result.finalUrl);
    snapshots.push(
      {
        ...page,
        metric: "http_status",
        value: result.status,
        dataQuality: "complete",
      },
      state("noindex", result.noindex),
      state("canonical_elsewhere", result.canonical),
      state("robots_blocked", result.blocked ? "Disallow matches" : null),
    );
    if (asset.isHome) {
      snapshots.push(
        state(
          "home_redirect_host",
          finalHost && finalHost !== hostOf(origin) ? finalHost : null,
        ),
      );
    }
  }

  const reached = [...checked.values()].filter(
    (c): c is Extract<Checked, { failed: false }> => !c.failed,
  );
  const failedShare =
    checked.size === 0 ? 1 : (checked.size - reached.length) / checked.size;
  const countsQuality =
    reached.length === 0
      ? ("failed" as const)
      : failedShare > MAX_FAILED_SHARE
        ? ("partial" as const)
        : ("complete" as const);
  const project = {
    ...base,
    scopeType: "project" as const,
    scopeKey: "project",
  };
  const indexable = reached.filter(
    (c) =>
      c.status >= 200 &&
      c.status < 300 &&
      !c.noindex &&
      !c.canonical &&
      !c.blocked,
  ).length;
  const serverErrors = reached.filter((c) => c.status >= 500).length;
  snapshots.push(
    {
      ...project,
      metric: "indexable_pages",
      value: reached.length > 0 ? indexable : null,
      sampleSize: reached.length,
      dataQuality: countsQuality,
    },
    {
      ...project,
      metric: "server_error_share",
      value:
        reached.length > 0
          ? Math.round((serverErrors / reached.length) * 1000) / 10
          : null,
      sampleSize: reached.length,
      dataQuality: countsQuality,
    },
  );

  // A site that never had a sitemap is not "unreachable"; one that had URLs
  // in the last 30 days and now lists none is.
  const hadSitemap = (history.get("sitemap_urls|project")?.[0] ?? 0) > 0;
  const sitemapCount = new Set(sitemap.entries.map((e) => e.url)).size;
  snapshots.push({
    ...project,
    metric: "sitemap_urls",
    value: sitemapCount === 0 && hadSitemap ? null : sitemapCount,
    textValue: sitemapCount === 0 && hadSitemap ? "unreachable" : null,
    // A child sitemap that timed out would read as a drop in sitemap URLs.
    dataQuality:
      sitemapCount >= MAX_SITEMAP_URLS ||
      (sitemap.incomplete && sitemapCount > 0)
        ? "partial"
        : "complete",
  });

  // One unreachable page is recorded on that page; the run is only partial
  // when too many failed for the project-level counts to be trusted.
  const quality = countsQuality;
  return {
    snapshots,
    quality,
    costs: [],
    errorMessage:
      quality === "failed" ? "No checked page could be reached." : null,
  };
};
