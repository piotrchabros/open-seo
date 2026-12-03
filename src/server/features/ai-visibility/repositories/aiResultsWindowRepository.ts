import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gte,
  inArray,
  lt,
  max,
  ne,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import {
  aiMatchAssessments,
  aiMatches,
  aiObservations,
  aiPrompts,
  aiRuns,
  aiSources,
} from "@/db/schema";
import type { AiEngine, AiResults, AiSentiment } from "@/shared/ai-visibility";
import {
  observationColumns,
  type ObservationWithPrompt,
} from "./AiVisibilityRepository";

interface AiResultsWindow {
  projectId: string;
  /** Inclusive ISO instant. */
  start: string;
  /** Exclusive ISO instant. */
  end: string;
  topic?: string;
  engines?: AiEngine[];
  promptId?: string;
  branded: "all" | "neutral" | "branded";
  competitorGap: boolean;
}

type SourceWindow = AiResultsWindow & { groupBy: "url" | "domain" };

// Keeps every IN list under D1's bind limit.
const KEY_CHUNK = 60;

// Windows filter on the run's created_at, never an observation's collected_at,
// which is null until an answer lands. A boolean column is used bare as a
// condition: it is 0/1 in SQLite and a real boolean in Postgres.
function filters(input: AiResultsWindow) {
  return [
    eq(aiRuns.projectId, input.projectId),
    gte(aiRuns.createdAt, input.start),
    lt(aiRuns.createdAt, input.end),
    ne(aiRuns.status, "queued"),
    input.engines ? inArray(aiObservations.engine, input.engines) : undefined,
    input.topic ? eq(aiPrompts.topic, input.topic) : undefined,
    input.promptId ? eq(aiObservations.promptId, input.promptId) : undefined,
    input.branded === "branded" ? sql`${aiObservations.branded}` : undefined,
    input.branded === "neutral"
      ? sql`NOT ${aiObservations.branded}`
      : undefined,
    input.competitorGap ? competitorGapCondition() : undefined,
  ];
}

// Mirrors the competitor-gap rule in aiVisibilityResults.ts: the own brand is
// neither mentioned nor cited while a competitor is.
function competitorGapCondition() {
  const forObservation = (own: boolean, outcome: ReturnType<typeof sql>) =>
    exists(
      db
        .select({ id: aiMatches.id })
        .from(aiMatches)
        .where(
          and(
            eq(aiMatches.observationId, aiObservations.id),
            own ? sql`${aiMatches.own}` : sql`NOT ${aiMatches.own}`,
            outcome,
          ),
        ),
    );
  return and(
    forObservation(
      true,
      sql`NOT ${aiMatches.mentioned} AND NOT ${aiMatches.cited}`,
    ),
    forObservation(false, sql`(${aiMatches.mentioned} OR ${aiMatches.cited})`),
  );
}

const answered = sql`${aiObservations.status} = 'completed' AND ${aiObservations.answerMarkdown} IS NOT NULL`;

/** Answers newest first plus the exact count. Same brand/sentiment rules as the row filter in aiVisibilityResults.ts. */
export async function listWindowAnswers(
  input: AiResultsWindow & {
    brand?: string;
    sentiment?: AiSentiment;
    limit: number;
  },
): Promise<{
  observations: (ObservationWithPrompt & { runCreatedAt: string })[];
  totalCount: number;
}> {
  const { brand, sentiment } = input;
  const brandCondition =
    (brand && brand !== "any") || sentiment
      ? exists(
          db
            .select({ id: aiMatches.id })
            .from(aiMatches)
            .leftJoin(
              aiMatchAssessments,
              eq(aiMatchAssessments.matchId, aiMatches.id),
            )
            .where(
              and(
                eq(aiMatches.observationId, aiObservations.id),
                sql`${aiMatches.mentioned}`,
                brand === "own" ? sql`${aiMatches.own}` : undefined,
                brand && brand !== "any" && brand !== "own"
                  ? eq(aiMatches.domain, brand)
                  : undefined,
                sentiment
                  ? eq(aiMatchAssessments.sentiment, sentiment)
                  : undefined,
              ),
            ),
        )
      : undefined;
  const where = and(...filters(input), brandCondition);

  const [observations, totals] = await Promise.all([
    db
      .select({ ...observationColumns, runCreatedAt: aiRuns.createdAt })
      .from(aiObservations)
      .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
      .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
      .where(where)
      .orderBy(
        desc(aiRuns.createdAt),
        desc(aiRuns.id),
        asc(aiPrompts.topic),
        asc(aiPrompts.text),
        asc(aiObservations.engine),
      )
      .limit(input.limit),
    db
      .select({ total: count().mapWith(Number) })
      .from(aiObservations)
      .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
      .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
      .where(where),
  ]);
  return { observations, totalCount: totals[0]?.total ?? 0 };
}

function sourceKey(groupBy: "url" | "domain") {
  return groupBy === "url" ? aiSources.url : aiSources.domain;
}

// Legacy rows stored a Google redirect instead of the page it hides; new rows
// store the page or nothing.
const notGoogleRedirect = sql`NOT ((${aiSources.domain} LIKE 'google.%' OR ${aiSources.domain} LIKE 'www.google.%') AND (${aiSources.url} LIKE '%/goto?%' OR ${aiSources.url} LIKE '%/url?%'))`;

/** Per (key, engine) distinct answered observations citing the key. */
export async function aggregateWindowSources(input: SourceWindow): Promise<
  {
    key: string;
    engine: AiEngine;
    domain: string;
    title: string | null;
    answers: number;
  }[]
> {
  const key = sourceKey(input.groupBy);
  return db
    .select({
      key,
      engine: aiObservations.engine,
      domain: max(aiSources.domain).mapWith(String),
      title:
        input.groupBy === "url"
          ? max(aiSources.title)
          : sql<string | null>`null`,
      answers: countDistinct(aiSources.observationId).mapWith(Number),
    })
    .from(aiSources)
    .innerJoin(aiObservations, eq(aiObservations.id, aiSources.observationId))
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...filters(input), answered, notGoogleRedirect))
    .groupBy(key, aiObservations.engine);
}

/** Distinct (key, promptId) pairs for the given page of keys. */
export async function listWindowSourcePrompts(
  input: SourceWindow,
  keys: string[],
): Promise<{ key: string; promptId: string }[]> {
  const key = sourceKey(input.groupBy);
  const rows: { key: string; promptId: string }[] = [];
  for (let offset = 0; offset < keys.length; offset += KEY_CHUNK) {
    rows.push(
      ...(await db
        .selectDistinct({ key, promptId: aiObservations.promptId })
        .from(aiSources)
        .innerJoin(
          aiObservations,
          eq(aiObservations.id, aiSources.observationId),
        )
        .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
        .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
        .where(
          and(
            ...filters(input),
            answered,
            notGoogleRedirect,
            inArray(key, keys.slice(offset, offset + KEY_CHUNK)),
          ),
        )),
    );
  }
  return rows;
}

type TopCitedPage = {
  url: string;
  domain: string;
  title: string | null;
  answers: number;
  lastCitedAt: string;
};

// Approximates the JS URL key (scheme, www. and trailing slash dropped). The
// literals are inline, not bound, so Postgres sees the same expression in
// SELECT and GROUP BY. replace() also hits a "www." inside a path, so groups
// can be coarser than the JS key: callers re-key max(url) and merge.
const pageKey = sql<string>`rtrim(replace(replace(replace(${aiSources.url}, 'https://', ''), 'http://', ''), 'www.', ''), '/')`;

/** Most cited pages in the window, one row per approximate URL key. */
export async function listTopCitedPages(input: {
  projectId: string;
  start: string;
  end: string;
  minAnswers: number;
  limit: number;
}): Promise<TopCitedPage[]> {
  const answerCount = countDistinct(aiSources.observationId);
  return db
    .select({
      url: max(aiSources.url).mapWith(String),
      domain: max(aiSources.domain).mapWith(String),
      title: max(aiSources.title),
      answers: answerCount.mapWith(Number),
      lastCitedAt: max(aiRuns.createdAt).mapWith(String),
    })
    .from(aiSources)
    .innerJoin(aiObservations, eq(aiObservations.id, aiSources.observationId))
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(
      and(
        ...filters({ ...input, branded: "all", competitorGap: false }),
        answered,
        notGoogleRedirect,
      ),
    )
    .groupBy(pageKey)
    .having(sql`${answerCount} >= ${input.minAnswers}`)
    .orderBy(desc(answerCount), asc(pageKey))
    .limit(input.limit);
}

/** Answered observations citing the page, newest first; the page is matched by the same key expression as listTopCitedPages. */
export async function listCitingAnswers(input: {
  projectId: string;
  start: string;
  end: string;
  url: string;
  limit: number;
}): Promise<
  {
    observationId: string;
    promptId: string;
    prompt: string;
    engine: AiEngine;
    answeredAt: string;
  }[]
> {
  // pageKey's replace() in JS: rtrim(replace(...)) drops every trailing slash.
  const key = input.url
    .replaceAll("https://", "")
    .replaceAll("http://", "")
    .replaceAll("www.", "")
    .replace(/\/+$/, "");
  const rows = await db
    .select({
      observationId: aiObservations.id,
      promptId: aiObservations.promptId,
      prompt: aiPrompts.text,
      engine: aiObservations.engine,
      collectedAt: aiObservations.collectedAt,
      runCreatedAt: aiRuns.createdAt,
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(
      and(
        ...filters({ ...input, branded: "all", competitorGap: false }),
        answered,
        exists(
          db
            .select({ id: aiSources.id })
            .from(aiSources)
            .where(
              and(
                eq(aiSources.observationId, aiObservations.id),
                eq(pageKey, key),
                notGoogleRedirect,
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(aiRuns.createdAt), desc(aiObservations.id))
    .limit(input.limit);
  return rows.map((row) => ({
    observationId: row.observationId,
    promptId: row.promptId,
    prompt: row.prompt,
    engine: row.engine,
    answeredAt: row.collectedAt ?? row.runCreatedAt,
  }));
}

/** The newest answer per (url, prompt, engine) that cites one of the exact urls. */
export async function listWindowCitingAnswers(
  input: { projectId: string; start: string; end: string },
  urls: string[],
): Promise<
  {
    url: string;
    promptId: string;
    engine: AiEngine;
    observationId: string;
    answeredAt: string;
  }[]
> {
  const answers = [];
  for (let offset = 0; offset < urls.length; offset += KEY_CHUNK) {
    const ranked = db
      .select({
        url: aiSources.url,
        promptId: aiObservations.promptId,
        engine: aiObservations.engine,
        observationId: aiObservations.id,
        collectedAt: aiObservations.collectedAt,
        runCreatedAt: aiRuns.createdAt,
        n: sql<number>`row_number() over (partition by ${aiSources.url}, ${aiObservations.promptId}, ${aiObservations.engine} order by ${aiRuns.createdAt} desc, ${aiObservations.id} desc)`.as(
          "n",
        ),
      })
      .from(aiSources)
      .innerJoin(aiObservations, eq(aiObservations.id, aiSources.observationId))
      .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
      .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
      .where(
        and(
          ...filters({ ...input, branded: "all", competitorGap: false }),
          answered,
          notGoogleRedirect,
          inArray(aiSources.url, urls.slice(offset, offset + KEY_CHUNK)),
        ),
      )
      .as("ranked");
    answers.push(
      ...(await db
        .select({
          url: ranked.url,
          promptId: ranked.promptId,
          engine: ranked.engine,
          observationId: ranked.observationId,
          collectedAt: ranked.collectedAt,
          runCreatedAt: ranked.runCreatedAt,
        })
        .from(ranked)
        .where(eq(ranked.n, 1))),
    );
  }
  return answers.map(({ collectedAt, runCreatedAt, ...answer }) => ({
    ...answer,
    answeredAt: collectedAt ?? runCreatedAt,
  }));
}

/** Brand domains matched in the window's answers, for source ownership. */
export async function listWindowBrandDomains(
  input: AiResultsWindow,
): Promise<{ domain: string; own: boolean }[]> {
  return db
    .selectDistinct({ domain: aiMatches.domain, own: aiMatches.own })
    .from(aiMatches)
    .innerJoin(aiObservations, eq(aiObservations.id, aiMatches.observationId))
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...filters(input)));
}

/** Answer counts by outcome, matching aiAnswerCoverage. */
export async function countWindowCoverage(
  input: AiResultsWindow,
): Promise<AiResults["coverage"]> {
  const tally = (condition: ReturnType<typeof sql>) =>
    sql<number>`COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`.mapWith(
      Number,
    );
  const rows = await db
    .select({
      expected: count().mapWith(Number),
      completed: tally(answered),
      noAnswer: tally(
        sql`${aiObservations.status} = 'completed' AND ${aiObservations.answerMarkdown} IS NULL`,
      ),
      failed: tally(sql`${aiObservations.status} = 'failed'`),
      pending: tally(sql`${aiObservations.status} = 'pending'`),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...filters(input)));
  return (
    rows[0] ?? { expected: 0, completed: 0, noAnswer: 0, failed: 0, pending: 0 }
  );
}
