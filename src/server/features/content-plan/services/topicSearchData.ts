import { groupBy } from "remeda";
import type {
  SearchPage,
  SearchQuery,
} from "@/server/features/content-plan/types";
import { loadPageKeys } from "@/server/features/growth-analysis/services/pageKeys";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import { actionUrlKey } from "@/shared/action-keys";

// Search Console reports a day about three days late.
const SEARCH_LAG_DAYS = 3;
const QUERY_ROWS = 1000;
// The most rows Search Console returns per request.
export const PAGE_ROWS = 25_000;
const DAY_MS = 86_400_000;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The `days` UTC days that end `SEARCH_LAG_DAYS` before `now`. */
export function searchWindow(days: number, now = new Date()) {
  const to = Date.parse(day(now.getTime())) - SEARCH_LAG_DAYS * DAY_MS;
  return { from: day(to - (days - 1) * DAY_MS), to: day(to) };
}

type Window = ReturnType<typeof searchWindow>;
type Totals = { clicks: number; impressions: number; positions: number };

export function sumRows(rows: Totals[]): Totals {
  const total = { clicks: 0, impressions: 0, positions: 0 };
  for (const row of rows) {
    total.clicks += row.clicks;
    total.impressions += row.impressions;
    total.positions += row.positions;
  }
  return total;
}

/** Position is weighted by impressions. */
export function toMetrics({ clicks, impressions, positions }: Totals) {
  return {
    clicks,
    impressions,
    position: impressions ? positions / impressions : 0,
  };
}

export const weigh = (row: {
  clicks: number;
  impressions: number;
  position: number;
}) => ({
  clicks: row.clicks,
  impressions: row.impressions,
  positions: row.position * row.impressions,
});

/** The top 1,000 queries. An unconnected or expectedly failing source gives a state. */
export async function readSearchQueries(
  projectId: string,
  { from, to }: Window,
): Promise<
  { state: "ok"; rows: SearchQuery[] } | { state: "not_connected" | "failed" }
> {
  try {
    const result = await GscService.getPerformance({
      projectId,
      startDate: from,
      endDate: to,
      dimensions: ["query"],
      rowLimit: QUERY_ROWS,
      dataState: "final",
    });
    const byKeyword = groupBy(
      result.rows.flatMap((row) => {
        const keyword = normalizeKeyword(row.keys?.[0] ?? "");
        return keyword ? [{ keyword, ...weigh(row) }] : [];
      }),
      (row) => row.keyword,
    );
    return {
      state: "ok",
      rows: Object.entries(byKeyword).map(([keyword, rows]) => ({
        keyword,
        ...toMetrics(sumRows(rows)),
      })),
    };
  } catch (error) {
    if (error instanceof GscNotConnectedError)
      return { state: "not_connected" };
    if (isExpectedGrantFailure(error)) return { state: "failed" };
    throw error;
  }
}

/** Own pages per query, for the given keywords, merged by where each URL leads. */
export async function readSearchPages(
  projectId: string,
  { from, to }: Window,
  keywords: Set<string>,
): Promise<SearchPage[]> {
  const [result, { urlKeyOf }] = await Promise.all([
    GscService.getPerformance({
      projectId,
      startDate: from,
      endDate: to,
      dimensions: ["query", "page"],
      rowLimit: PAGE_ROWS,
      dataState: "final",
    }),
    loadPageKeys(projectId),
  ]);
  const rows = result.rows.flatMap((row) => {
    const keyword = normalizeKeyword(row.keys?.[0] ?? "");
    const url = row.keys?.[1] ?? "";
    const urlKey = urlKeyOf(url);
    return keywords.has(keyword) && urlKey
      ? [{ keyword, url, urlKey, ...weigh(row) }]
      : [];
  });
  return Object.values(
    groupBy(rows, (row) => `${row.keyword}\n${row.urlKey}`),
  ).map((group) => ({
    keyword: group[0].keyword,
    // The final page's own URL when Search Console has it, not a redirected one.
    url: (group.find((row) => actionUrlKey(row.url) === row.urlKey) ?? group[0])
      .url,
    urlKey: group[0].urlKey,
    ...toMetrics(sumRows(group)),
  }));
}
