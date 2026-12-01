import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import {
  getAiTraffic,
  getSeoCrawlerTraffic,
  getSitemapCoverage,
  getTrafficLogs,
  getTrafficOverview,
  getTrafficSetup,
} from "@/serverFunctions/traffic";
import { formatCount } from "@/shared/format";
import type {
  SitemapCoverageInput,
  TrafficSearch,
  TrafficViewInput,
} from "@/types/schemas/traffic";

export { formatCount };

export type TrafficSetup = Awaited<ReturnType<typeof getTrafficSetup>>;
export type TrafficOverviewData = Awaited<
  ReturnType<typeof getTrafficOverview>
>;
export type AiTrafficData = Awaited<ReturnType<typeof getAiTraffic>>;
export type SeoTrafficData = Awaited<ReturnType<typeof getSeoCrawlerTraffic>>;
export type CrawlHealthData = AiTrafficData["crawlHealth"];
export type TrafficLogRow = Awaited<
  ReturnType<typeof getTrafficLogs>
>["rows"][number];
export type SitemapCoverageData = Awaited<
  ReturnType<typeof getSitemapCoverage>
>;

const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;
const DAY_MS = 86_400_000;
const LIVE_MS = DAY_MS;

export const trafficKey = (projectId: string) =>
  ["traffic", projectId] as const;

export const trafficSetupQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...trafficKey(projectId), "setup"],
    queryFn: () => getTrafficSetup({ data: { projectId } }),
  });

export const trafficOverviewQueryOptions = (input: TrafficViewInput) =>
  queryOptions({
    queryKey: [...trafficKey(input.projectId), "overview", input],
    queryFn: () => getTrafficOverview({ data: input }),
  });

export const aiTrafficQueryOptions = (input: TrafficViewInput) =>
  queryOptions({
    queryKey: [...trafficKey(input.projectId), "ai", input],
    queryFn: () => getAiTraffic({ data: input }),
  });

export const seoTrafficQueryOptions = (input: TrafficViewInput) =>
  queryOptions({
    queryKey: [...trafficKey(input.projectId), "seo", input],
    queryFn: () => getSeoCrawlerTraffic({ data: input }),
  });

export const trafficLogsInfiniteOptions = (input: TrafficViewInput) =>
  infiniteQueryOptions({
    queryKey: [...trafficKey(input.projectId), "logs", input],
    queryFn: ({ pageParam }) =>
      getTrafficLogs({ data: { ...input, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

export const sitemapCoverageQueryOptions = (input: SitemapCoverageInput) =>
  queryOptions({
    queryKey: [...trafficKey(input.projectId), "sitemap", input],
    queryFn: () => getSitemapCoverage({ data: input }),
  });

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The date range a view asks for. Rollups cover full UTC days, so it ends
 * yesterday; the raw log can include today.
 */
export function trafficViewInput(
  projectId: string,
  search: TrafficSearch,
  { includeToday = false }: { includeToday?: boolean } = {},
): TrafficViewInput {
  const days = RANGE_DAYS[search.range ?? "30d"];
  const to = Date.now() - (includeToday ? 0 : DAY_MS);
  return {
    projectId,
    from: utcDay(to - (days - 1) * DAY_MS),
    to: utcDay(to),
    bots: search.bot ? [search.bot] : undefined,
  };
}

/** A hit arrived in the last 24 hours. */
export const isLive = (lastHitAt: string | null | undefined) =>
  lastHitAt != null && Date.now() - new Date(lastHitAt).getTime() < LIVE_MS;

/** Connected, but the last hit is more than 24 hours old. */
export const isStale = (lastHitAt: string | null | undefined) =>
  lastHitAt != null && !isLive(lastHitAt);

/** "Mar 4, 2026" for a "2026-03-04" UTC day. */
export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** "12.5%" for a 0–1 share. */
export const formatPercent = (share: number) =>
  share.toLocaleString("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  });
