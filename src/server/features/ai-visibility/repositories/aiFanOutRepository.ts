import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  max,
  min,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import type { runBatch } from "@/db/runBatch";
import {
  aiFanOutQueries,
  aiObservations,
  aiPrompts,
  aiRuns,
} from "@/db/schema";
import { AI_FAN_OUT_ENGINES, type AiEngine } from "@/shared/ai-visibility";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

interface FanOutWindow {
  projectId: string;
  engine?: AiEngine;
  promptId?: string;
  /** Inclusive ISO instant. */
  start?: string;
  /** Exclusive ISO instant. */
  end?: string;
}

/** Statements that replace an answer's fan-out queries, for the caller's batch. */
export function replaceFanOutQueries(
  tx: Tx,
  observationId: string,
  rows: (typeof aiFanOutQueries.$inferInsert)[],
) {
  return [
    tx
      .delete(aiFanOutQueries)
      .where(eq(aiFanOutQueries.observationId, observationId)),
    // D1 allows 100 bound parameters per statement: 5 columns per query.
    ...chunk(rows, 20).map((part) => tx.insert(aiFanOutQueries).values(part)),
  ];
}

// Answers are dated by when they were collected, as in the ads reads.
function answerFilters(w: FanOutWindow) {
  return [
    eq(aiRuns.projectId, w.projectId),
    eq(aiObservations.status, "completed"),
    isNotNull(aiObservations.answerMarkdown),
    w.engine && eq(aiObservations.engine, w.engine),
    w.promptId && eq(aiObservations.promptId, w.promptId),
    w.start && gte(aiObservations.collectedAt, w.start),
    w.end && lt(aiObservations.collectedAt, w.end),
  ].filter((c) => c !== undefined && c !== "");
}

/** Per engine: answers, and how many of them listed at least one query. */
export async function listFanOutCoverage(w: FanOutWindow) {
  return db
    .select({
      engine: aiObservations.engine,
      answered: count().mapWith(Number),
      collected:
        sql<number>`COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM ${aiFanOutQueries} WHERE ${aiFanOutQueries.observationId} = ${aiObservations.id}) THEN 1 ELSE 0 END), 0)`.mapWith(
          Number,
        ),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(and(...answerFilters(w)))
    .groupBy(aiObservations.engine);
}

/** Queries per prompt and engine, from the engines that list them. */
export async function listFanOutRows(w: FanOutWindow) {
  return db
    .select({
      query: max(aiFanOutQueries.query).mapWith(String),
      queryKey: aiFanOutQueries.queryKey,
      promptId: aiObservations.promptId,
      prompt: aiPrompts.text,
      engine: aiObservations.engine,
      answers: count().mapWith(Number),
      lastSeenAt: max(aiObservations.collectedAt).mapWith(String),
    })
    .from(aiFanOutQueries)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiFanOutQueries.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(
      and(
        ...answerFilters(w),
        inArray(aiObservations.engine, AI_FAN_OUT_ENGINES),
      ),
    )
    .groupBy(
      aiFanOutQueries.queryKey,
      aiObservations.promptId,
      aiObservations.engine,
      aiPrompts.text,
    );
}

/** First time the project stored a fan-out query; null when never. */
export async function getFanOutStart(projectId: string) {
  const [row] = await db
    .select({ start: min(aiObservations.collectedAt) })
    .from(aiFanOutQueries)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiFanOutQueries.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(
      and(
        ...answerFilters({ projectId }),
        inArray(aiObservations.engine, AI_FAN_OUT_ENGINES),
      ),
    );
  return row?.start ?? null;
}

/** One answer's queries, in the engine's order. */
export async function listAnswerFanOutQueries(
  projectId: string,
  observationId: string,
) {
  const rows = await db
    .select({ query: aiFanOutQueries.query })
    .from(aiFanOutQueries)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiFanOutQueries.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(
      and(
        eq(aiRuns.projectId, projectId),
        eq(aiFanOutQueries.observationId, observationId),
      ),
    )
    .orderBy(asc(aiFanOutQueries.position));
  return rows.map((row) => row.query);
}

/** Whether the project has an answer that listed this normalized query. */
export async function hasFanOutQuery(projectId: string, queryKey: string) {
  const [row] = await db
    .select({ id: aiFanOutQueries.id })
    .from(aiFanOutQueries)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiFanOutQueries.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(
      and(
        eq(aiRuns.projectId, projectId),
        eq(aiFanOutQueries.queryKey, queryKey),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The most repeated query keys since `since` in one market. */
export async function listTopFanOutKeys(
  projectId: string,
  input: { locationCode: number; since: string; limit: number },
) {
  const rows = await db
    .select({ queryKey: aiFanOutQueries.queryKey })
    .from(aiFanOutQueries)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiFanOutQueries.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(
      and(
        ...answerFilters({ projectId, start: input.since }),
        eq(aiRuns.locationCode, input.locationCode),
        inArray(aiObservations.engine, AI_FAN_OUT_ENGINES),
      ),
    )
    .groupBy(aiFanOutQueries.queryKey)
    .orderBy(
      desc(count()),
      desc(max(aiObservations.collectedAt)),
      asc(aiFanOutQueries.queryKey),
    )
    .limit(input.limit);
  return rows.map((row) => row.queryKey);
}
