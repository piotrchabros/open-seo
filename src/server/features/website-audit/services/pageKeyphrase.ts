/**
 * Picks the focus keyphrase each checked page is judged against: the page's
 * best ranking keyword from the audit's own organic data, else one taken from
 * its H1, else from its title. No lookups, no model.
 */
import { headingKeyphrase } from "@/shared/article-check";
import type { KeyphraseSource } from "@/types/schemas/websiteAuditContent";

export type RankedKeywordRow = {
  keyword: string;
  url: string;
  position: number;
  searchVolume: number | null;
  etv: number | null;
};

/** Lower-cased host without `www.` plus the path without a trailing slash; query and hash ignored. */
export function pageKey(url: string): string | null {
  try {
    const { hostname, pathname } = new URL(url);
    const host = hostname.toLowerCase().replace(/^www\./, "");
    return `${host}${pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Better first: more traffic, then more searches, then a higher position, then the keyword. */
function compareRanked(a: RankedKeywordRow, b: RankedKeywordRow): number {
  return (
    (b.etv ?? 0) - (a.etv ?? 0) ||
    (b.searchVolume ?? 0) - (a.searchVolume ?? 0) ||
    a.position - b.position ||
    a.keyword.localeCompare(b.keyword)
  );
}

/** The best ranking keyword of each page. */
export function rankedByPage(
  rows: RankedKeywordRow[],
): Map<string, RankedKeywordRow> {
  const best = new Map<string, RankedKeywordRow>();
  for (const row of rows) {
    const key = pageKey(row.url);
    if (!key) continue;
    const current = best.get(key);
    if (!current || compareRanked(row, current) < 0) best.set(key, row);
  }
  return best;
}

/** Estimated organic traffic of each page: the sum of its keywords' etv. */
export function trafficByPage(rows: RankedKeywordRow[]): Map<string, number> {
  const traffic = new Map<string, number>();
  for (const row of rows) {
    const key = pageKey(row.url);
    if (!key) continue;
    traffic.set(key, (traffic.get(key) ?? 0) + (row.etv ?? 0));
  }
  return traffic;
}

export function chooseKeyphrase(
  input: {
    url: string;
    h1: string | null;
    title: string | null;
    language: string;
  },
  ranked: Map<string, RankedKeywordRow>,
): {
  text: string;
  source: KeyphraseSource;
  position: number | null;
  searchVolume: number | null;
} | null {
  const key = pageKey(input.url);
  const ranking = key ? ranked.get(key) : undefined;
  if (ranking) {
    return {
      text: ranking.keyword,
      source: "ranking",
      position: ranking.position,
      searchVolume: ranking.searchVolume,
    };
  }
  const fromH1 = input.h1 ? headingKeyphrase(input.h1, input.language) : null;
  if (fromH1) {
    return { text: fromH1, source: "h1", position: null, searchVolume: null };
  }
  const fromTitle = input.title
    ? headingKeyphrase(input.title, input.language)
    : null;
  if (fromTitle) {
    return {
      text: fromTitle,
      source: "title",
      position: null,
      searchVolume: null,
    };
  }
  return null;
}
