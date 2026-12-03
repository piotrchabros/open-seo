import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { chunk, groupBy, uniqueBy } from "remeda";
import { DB_BATCH_SIZE, runBatch } from "@/db/runBatch";
import {
  contentKeywordFetches,
  contentKeywordSources,
  contentTopicBuilds,
  contentTopicKeywords,
  contentTopics,
  keywordMetrics,
} from "@/db/schema";
import { storedIds } from "@/server/features/content-plan/repositories/topicSearchWrites";
import type {
  KeywordSourceInput,
  Market,
  MetricInput,
  TopicScoreRow,
} from "@/server/features/content-plan/types";

export { saveSearchData } from "@/server/features/content-plan/repositories/topicSearchWrites";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

const kw = contentTopicKeywords;
const ID_LIST_SIZE = 90;
// Keywords per CASE placement update: 3 params each plus 7 for the rest.
const CASE_KEYWORDS = 30;
// Inputs per `addKeywords` batch: at most 58 statements.
const ADD_KEYWORDS_CHUNK = 300;
// Rows per insert at D1's 100 parameters, by column count. Columns with a
// default are bound too.
const KEYWORD_ROWS = 7;
const SOURCE_ROWS = 20;
const METRIC_ROWS = 9;
const TOPIC_ROWS = 8;
const SCORE_BATCH = 50;
// Literals, not parameters: a placement update must stay within D1's 100
// parameters.
const isUndecided = sql`${contentTopics.status} = 'active' and not ${contentTopics.pinned} and not ${contentTopics.editedByUser}`;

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
  // A keyword and its source stay in one batch.
  for (const part of chunk(inputs, ADD_KEYWORDS_CHUNK)) {
    await runBatch(await keywordStatements(projectId, part, now));
  }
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

/**
 * Opens the new topics and places or sets aside keywords; "user" placements
 * and the keywords of decided topics stay.
 */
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
  // The user may have decided on a keyword's topic during the build.
  const movable = (tx: Tx, ids: string[]) =>
    and(
      eq(kw.projectId, projectId),
      inArray(kw.id, ids),
      ne(kw.placement, "user"),
      or(
        isNull(kw.topicId),
        inArray(
          kw.topicId,
          tx
            .select({ id: contentTopics.id })
            .from(contentTopics)
            .where(and(eq(contentTopics.projectId, projectId), isUndecided)),
        ),
      ),
    );
  const byReason = groupBy(input.setAside, (s) => s.reason);
  // One CASE update places up to CASE_KEYWORDS keywords in any topics.
  const placeStatements = chunk(input.placements, CASE_KEYWORDS).map(
    (part) => (tx: Tx) =>
      tx
        .update(kw)
        .set({
          topicId: sql`case ${kw.id} ${sql.join(
            part.map((p) => sql`when ${p.keywordId} then ${p.topicId}`),
            sql` `,
          )} end`,
          placement,
          // The scoring step marks the main keyword of the topic it joins.
          isMain: false,
          setAsideReason: null,
          updatedAt: now,
        })
        .where(
          movable(
            tx,
            part.map((p) => p.keywordId),
          ),
        ),
  );
  const statements: ((tx: Tx) => Promise<unknown>)[] = [
    ...chunk(topicRows, TOPIC_ROWS).map(
      (rows) => (tx: Tx) => tx.insert(contentTopics).values(rows),
    ),
    ...placeStatements,
    ...Object.values(byReason).flatMap((rows) =>
      chunk(rows, ID_LIST_SIZE).map(
        (part) => (tx: Tx) =>
          tx
            .update(kw)
            .set({
              topicId: null,
              isMain: false,
              placement,
              setAsideReason: part[0]?.reason ?? null,
              updatedAt: now,
            })
            .where(
              movable(
                tx,
                part.map((p) => p.keywordId),
              ),
            ),
      ),
    ),
  ];
  // A purchase is a model grouping: at most 15 topics and 150 placements, about
  // 24 statements, so its cost always lands in the batch with its data.
  if (purchase) {
    statements.push((tx) =>
      costStatement(tx, projectId, purchase.buildId, purchase.costUsd),
    );
  }
  for (const part of chunk(statements, DB_BATCH_SIZE)) {
    await runBatch((tx) => part.map((statement) => statement(tx)));
  }
}

/** Writes each topic's score fields and marks its main keyword. */
export async function saveScores(
  projectId: string,
  rows: TopicScoreRow[],
  now: string,
  includeDecided = false,
): Promise<void> {
  for (const part of chunk(rows, SCORE_BATCH)) {
    await runBatch((tx) =>
      part.flatMap(({ mainKeywordId, id, ...fields }) => {
        // The user may have decided on the topic during the build. A rescore
        // after a decision passes `includeDecided`; merged topics stay out.
        const undecided = includeDecided
          ? and(
              eq(contentTopics.id, id),
              eq(contentTopics.projectId, projectId),
              ne(contentTopics.status, "merged"),
            )
          : and(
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
