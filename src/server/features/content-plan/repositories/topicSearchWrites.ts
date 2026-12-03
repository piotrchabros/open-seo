import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { chunk, groupBy, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import { contentKeywordPages, contentTopicKeywords } from "@/db/schema";
import type {
  SearchPage,
  SearchQuery,
} from "@/server/features/content-plan/types";

const kw = contentTopicKeywords;
const ID_LIST_SIZE = 90;
const PAGE_ROWS = 16;
const PAGES_PER_KEYWORD = 5;
// Per batch: 1 page delete, 70 value updates and at most 22 page inserts.
const SEARCH_KEYWORDS = 70;

/** Ids of the stored keywords among `keywords`. */
export async function storedIds(projectId: string, keywords: string[]) {
  const ids = new Map<string, string>();
  for (const part of chunk(keywords, ID_LIST_SIZE)) {
    const rows = await db
      .select({ id: kw.id, keyword: kw.keyword })
      .from(kw)
      .where(and(eq(kw.projectId, projectId), inArray(kw.keyword, part)));
    for (const row of rows) ids.set(row.keyword, row.id);
  }
  return ids;
}

/**
 * Replaces the Search Console values of every keyword, in bounded batches.
 * A read that fails for good midway leaves mixed periods until the next refresh.
 */
export async function saveSearchData(
  projectId: string,
  input: {
    from: string;
    to: string;
    now: string;
    queries: SearchQuery[];
    pages: SearchPage[];
  },
): Promise<void> {
  const { from, to, now } = input;
  const queryByKeyword = new Map(input.queries.map((q) => [q.keyword, q]));
  const pagesByKeyword = groupBy(input.pages, (p) => p.keyword);
  const keywords = [
    ...new Set([...queryByKeyword.keys(), ...Object.keys(pagesByKeyword)]),
  ];
  const ids = await storedIds(projectId, keywords);

  for (const part of chunk(keywords, SEARCH_KEYWORDS)) {
    const partIds = part.flatMap((keyword) => ids.get(keyword) ?? []);
    const pageRows = part.flatMap((keyword) => {
      const keywordId = ids.get(keyword);
      if (!keywordId) return [];
      return sortBy(pagesByKeyword[keyword] ?? [], [
        (p) => p.impressions,
        "desc",
      ])
        .slice(0, PAGES_PER_KEYWORD)
        .map(({ urlKey, url, clicks, impressions, position }) => ({
          keywordId,
          urlKey,
          url,
          clicks,
          impressions,
          position,
        }));
    });
    await runBatch((tx) => [
      tx
        .delete(contentKeywordPages)
        .where(inArray(contentKeywordPages.keywordId, partIds)),
      ...part.flatMap((keyword) => {
        const q = queryByKeyword.get(keyword);
        if (!q) return [];
        return tx
          .update(kw)
          .set({
            searchClicks: q.clicks,
            searchImpressions: q.impressions,
            searchPosition: q.position,
            searchFrom: from,
            searchTo: to,
            updatedAt: now,
          })
          .where(and(eq(kw.projectId, projectId), eq(kw.keyword, keyword)));
      }),
      ...chunk(pageRows, PAGE_ROWS).map((rows) =>
        tx.insert(contentKeywordPages).values(rows),
      ),
    ]);
  }

  // Keywords with values from an earlier read that this read did not return.
  const fresh = new Set(
    [...queryByKeyword.keys()].flatMap((keyword) => ids.get(keyword) ?? []),
  );
  const held = await db
    .select({ id: kw.id })
    .from(kw)
    .where(and(eq(kw.projectId, projectId), isNotNull(kw.searchFrom)));
  const staleIds = held.map((row) => row.id).filter((id) => !fresh.has(id));
  for (const part of chunk(staleIds, ID_LIST_SIZE)) {
    await runBatch((tx) => [
      tx
        .update(kw)
        .set({
          searchClicks: null,
          searchImpressions: null,
          searchPosition: null,
          searchFrom: null,
          searchTo: null,
        })
        .where(and(eq(kw.projectId, projectId), inArray(kw.id, part))),
      tx
        .delete(contentKeywordPages)
        .where(inArray(contentKeywordPages.keywordId, part)),
    ]);
  }
}
