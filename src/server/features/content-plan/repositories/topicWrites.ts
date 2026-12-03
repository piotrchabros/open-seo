import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { chunk, groupBy, sortBy, uniqueBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  contentKeywordFetches,
  contentKeywordPages,
  contentKeywordSources,
  contentTopicBuilds,
  contentTopicKeywords,
  contentTopics,
  keywordMetrics,
} from "@/db/schema";
import type {
  KeywordSourceInput,
  Market,
  MetricInput,
  SearchPage,
  SearchQuery,
  TopicScoreRow,
} from "@/server/features/content-plan/types";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

const kw = contentTopicKeywords;
const ID_LIST_SIZE = 90;
// Rows per insert at D1's 100 parameters, by column count.
const KEYWORD_ROWS = 7;
const SOURCE_ROWS = 20;
const PAGE_ROWS = 16;
const METRIC_ROWS = 9;
const TOPIC_ROWS = 10;
const PAGES_PER_KEYWORD = 5;
const SCORE_BATCH = 50;

/** Ids of the stored keywords among `keywords`. */
async function storedIds(projectId: string, keywords: string[]) {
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

/** Statements that add the keywords that are not stored yet, then every source. Idempotent. */
async function keywordStatements(
  projectId: string,
  inputs: KeywordSourceInput[],
  now: string,
): Promise<(tx: Tx) => Promise<unknown>[]> {
  const ids = await storedIds(projectId, [
    ...new Set(inputs.map((i) => i.keyword)),
  ]);
  const keywordRows = inputs.flatMap(({ keyword }) => {
    if (ids.has(keyword)) return [];
    const id = crypto.randomUUID();
    ids.set(keyword, id);
    return [
      {
        id,
        projectId,
        keyword,
        placement: "rule" as const,
        createdAt: now,
        updatedAt: now,
      },
    ];
  });
  // Postgres refuses an upsert that names one row twice.
  const unique = uniqueBy(
    inputs,
    (i) => `${i.source}|${i.detail}|${i.keyword}`,
  );
  const sourceRows = unique.flatMap((input) => {
    const keywordId = ids.get(input.keyword);
    if (!keywordId) return [];
    return [
      {
        keywordId,
        source: input.source,
        detail: input.detail,
        position: input.position,
        collectedAt: now,
      },
    ];
  });
  return (tx) => [
    ...chunk(keywordRows, KEYWORD_ROWS).map((rows) =>
      tx.insert(kw).values(rows).onConflictDoNothing(),
    ),
    ...chunk(sourceRows, SOURCE_ROWS).map((rows) =>
      tx
        .insert(contentKeywordSources)
        .values(rows)
        .onConflictDoUpdate({
          target: [
            contentKeywordSources.keywordId,
            contentKeywordSources.source,
            contentKeywordSources.detail,
          ],
          set: {
            position: sql`excluded.position`,
            collectedAt: sql`excluded.collected_at`,
          },
        }),
    ),
  ];
}

export async function addKeywords(
  projectId: string,
  inputs: KeywordSourceInput[],
  now: string,
): Promise<void> {
  if (inputs.length === 0) return;
  const statements = await keywordStatements(projectId, inputs, now);
  await runBatch(statements);
}

function costStatement(
  tx: Tx,
  projectId: string,
  buildId: string,
  costUsd: number,
) {
  return tx
    .update(contentTopicBuilds)
    .set({
      actualCostUsd: sql`${contentTopicBuilds.actualCostUsd} + ${costUsd}`,
    })
    .where(
      and(
        eq(contentTopicBuilds.id, buildId),
        eq(contentTopicBuilds.projectId, projectId),
      ),
    );
}

/** Replaces the Search Console values of every keyword. */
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
  const ids = await storedIds(projectId, [
    ...new Set(input.pages.map((p) => p.keyword)),
  ]);
  const pageRows = Object.values(
    groupBy(input.pages, (p) => p.keyword),
  ).flatMap((group) =>
    sortBy(group, [(p) => p.impressions, "desc"])
      .slice(0, PAGES_PER_KEYWORD)
      .flatMap((p) => {
        const keywordId = ids.get(p.keyword);
        if (!keywordId) return [];
        const { urlKey, url, clicks, impressions, position } = p;
        return [{ keywordId, urlKey, url, clicks, impressions, position }];
      }),
  );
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
      .where(eq(kw.projectId, projectId)),
    tx
      .delete(contentKeywordPages)
      .where(
        inArray(
          contentKeywordPages.keywordId,
          tx.select({ id: kw.id }).from(kw).where(eq(kw.projectId, projectId)),
        ),
      ),
    ...input.queries.map((q) =>
      tx
        .update(kw)
        .set({
          searchClicks: q.clicks,
          searchImpressions: q.impressions,
          searchPosition: q.position,
          searchFrom: from,
          searchTo: to,
          updatedAt: now,
        })
        .where(and(eq(kw.projectId, projectId), eq(kw.keyword, q.keyword))),
    ),
    ...chunk(pageRows, PAGE_ROWS).map((rows) =>
      tx.insert(contentKeywordPages).values(rows),
    ),
  ]);
}

/** One purchase: its metrics, keywords and fetch log, and its cost, in one batch. */
export async function savePurchase(
  projectId: string,
  buildId: string,
  input: {
    costUsd: number;
    market: Market;
    now: string;
    metrics: MetricInput[];
    keywords?: KeywordSourceInput[];
    fetch?: { competitorDomain: string; rowCount: number };
  },
): Promise<void> {
  const { market, now, fetch } = input;
  const keywords = await keywordStatements(
    projectId,
    input.keywords ?? [],
    now,
  );
  const metricRows = input.metrics.map((m) => ({
    projectId,
    keyword: m.keyword,
    locationCode: market.locationCode,
    languageCode: market.languageCode,
    searchVolume: m.searchVolume,
    cpc: m.cpc,
    competition: m.competition,
    keywordDifficulty: m.keywordDifficulty,
    intent: m.intent,
    monthlySearches: JSON.stringify(m.monthlySearches),
    fetchedAt: now,
  }));
  await runBatch((tx) => [
    ...chunk(metricRows, METRIC_ROWS).map((rows) =>
      tx
        .insert(keywordMetrics)
        .values(rows)
        .onConflictDoUpdate({
          target: [
            keywordMetrics.projectId,
            keywordMetrics.keyword,
            keywordMetrics.locationCode,
            keywordMetrics.languageCode,
          ],
          set: {
            searchVolume: sql`excluded.search_volume`,
            cpc: sql`excluded.cpc`,
            competition: sql`excluded.competition`,
            keywordDifficulty: sql`excluded.keyword_difficulty`,
            intent: sql`excluded.intent`,
            monthlySearches: sql`excluded.monthly_searches`,
            fetchedAt: sql`excluded.fetched_at`,
          },
        }),
    ),
    ...keywords(tx),
    ...(fetch
      ? [
          tx
            .insert(contentKeywordFetches)
            .values({
              projectId,
              competitorDomain: fetch.competitorDomain,
              ...market,
              fetchedAt: now,
              rowCount: fetch.rowCount,
            })
            .onConflictDoUpdate({
              target: [
                contentKeywordFetches.projectId,
                contentKeywordFetches.competitorDomain,
                contentKeywordFetches.locationCode,
                contentKeywordFetches.languageCode,
              ],
              set: { fetchedAt: now, rowCount: fetch.rowCount },
            }),
        ]
      : []),
    costStatement(tx, projectId, buildId, input.costUsd),
  ]);
}

/** Opens the new topics and places or sets aside keywords; "user" placements stay. */
export async function saveGrouping(
  projectId: string,
  input: {
    newTopics: { id: string; name: string }[];
    placements: { keywordId: string; topicId: string }[];
    setAside: {
      keywordId: string;
      reason: "competitor_brand" | "own_brand" | "off_offer";
    }[];
    placement: "rule" | "model";
    now: string;
    purchase?: { buildId: string; costUsd: number };
  },
): Promise<void> {
  const { now, placement, purchase } = input;
  const topicRows = input.newTopics.map((t) => ({
    id: t.id,
    projectId,
    name: t.name,
    origin: "build" as const,
    // Placeholders until the scoring step.
    recommendation: "new_page" as const,
    reasonKey: "not_scored" as const,
    score: 0,
    createdAt: now,
    updatedAt: now,
  }));
  const movable = (ids: string[]) =>
    and(
      eq(kw.projectId, projectId),
      inArray(kw.id, ids),
      ne(kw.placement, "user"),
    );
  const byTopic = groupBy(input.placements, (p) => p.topicId);
  const byReason = groupBy(input.setAside, (s) => s.reason);
  await runBatch((tx) => [
    ...chunk(topicRows, TOPIC_ROWS).map((rows) =>
      tx.insert(contentTopics).values(rows),
    ),
    ...Object.entries(byTopic).flatMap(([topicId, rows]) =>
      chunk(rows, ID_LIST_SIZE).map((part) =>
        tx
          .update(kw)
          .set({
            topicId,
            placement,
            // The scoring step marks the main keyword of the topic it joins.
            isMain: false,
            setAsideReason: null,
            updatedAt: now,
          })
          .where(movable(part.map((p) => p.keywordId))),
      ),
    ),
    ...Object.values(byReason).flatMap((rows) =>
      chunk(rows, ID_LIST_SIZE).map((part) =>
        tx
          .update(kw)
          .set({
            topicId: null,
            isMain: false,
            placement,
            setAsideReason: part[0]?.reason ?? null,
            updatedAt: now,
          })
          .where(movable(part.map((p) => p.keywordId))),
      ),
    ),
    ...(purchase
      ? [costStatement(tx, projectId, purchase.buildId, purchase.costUsd)]
      : []),
  ]);
}

/** Writes each topic's score fields and marks its main keyword. */
export async function saveScores(
  projectId: string,
  rows: TopicScoreRow[],
  now: string,
): Promise<void> {
  for (const part of chunk(rows, SCORE_BATCH)) {
    await runBatch((tx) =>
      part.flatMap(({ mainKeywordId, id, ...fields }) => {
        // The user may have decided on the topic during the build.
        const undecided = and(
          eq(contentTopics.id, id),
          eq(contentTopics.projectId, projectId),
          eq(contentTopics.status, "active"),
          eq(contentTopics.pinned, false),
          eq(contentTopics.editedByUser, false),
        );
        return [
          tx
            .update(contentTopics)
            .set({ ...fields, updatedAt: now })
            .where(undecided),
          tx
            .update(kw)
            .set({
              isMain: mainKeywordId ? sql`${kw.id} = ${mainKeywordId}` : false,
            })
            .where(
              and(
                eq(kw.projectId, projectId),
                inArray(
                  kw.topicId,
                  tx
                    .select({ id: contentTopics.id })
                    .from(contentTopics)
                    .where(undecided),
                ),
              ),
            ),
        ];
      }),
    );
  }
}
