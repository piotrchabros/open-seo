import {
  and,
  countDistinct,
  eq,
  gte,
  inArray,
  lt,
  notInArray,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import {
  aiMatchAssessments,
  aiMatches,
  aiObservations,
  aiPrompts,
  aiRuns,
  aiTrackers,
} from "@/db/schema";
import type { AiEngine } from "@/shared/ai-visibility";

interface MetricWindow {
  projectId: string;
  /** Inclusive ISO instant. */
  start: string;
  /** Exclusive ISO instant. */
  end: string;
  engines?: AiEngine[];
  topic?: string;
}

// Windows filter on the run's created_at, never an observation's collected_at,
// which is null until an answer lands. Branded prompts and runs still in
// flight are not part of any metric.
function windowFilters(input: MetricWindow) {
  return [
    eq(aiRuns.projectId, input.projectId),
    gte(aiRuns.createdAt, input.start),
    lt(aiRuns.createdAt, input.end),
    notInArray(aiRuns.status, ["queued", "running"]),
    eq(aiObservations.branded, false),
    input.engines ? inArray(aiObservations.engine, input.engines) : undefined,
    input.topic ? eq(aiPrompts.topic, input.topic) : undefined,
  ];
}

// A boolean column is used bare as a condition: it is 0/1 in SQLite and a
// real boolean in Postgres, and `col = 1` would fail on the latter.
const answered = sql`${aiObservations.status} = 'completed' AND ${aiObservations.answerMarkdown} IS NOT NULL`;
const count = (condition: ReturnType<typeof sql>) =>
  sql<number>`COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`.mapWith(
    Number,
  );

/** Per (prompt, engine) counts of the own brand's results in the window. */
export async function getMetricTallies(input: MetricWindow) {
  const mentioned = sql`${answered} AND ${aiMatches.mentioned}`;
  const ranked = sql`${answered} AND ${aiMatches.firstMention} IS NOT NULL`;
  const cited = sql`${answered} AND ${aiMatches.cited}`;
  const citedAs = (quality: "primary" | "supporting" | "passing") =>
    count(sql`${cited} AND ${aiMatchAssessments.citationQuality} = ${quality}`);

  return db
    .select({
      promptId: aiObservations.promptId,
      engine: aiObservations.engine,
      topic: aiPrompts.topic,
      prompt: aiPrompts.text,
      answered: count(answered),
      failed: count(sql`${aiObservations.status} = 'failed'`),
      mentions: count(mentioned),
      citations: count(cited),
      citedPrimary: citedAs("primary"),
      citedSupporting: citedAs("supporting"),
      citedPassing: citedAs("passing"),
      citedUnassessed: count(
        sql`${cited} AND (${aiMatchAssessments.matchId} IS NULL OR ${aiMatchAssessments.citationQuality} = 'none')`,
      ),
      // Same rule as summarizeAiBrands: 1 + tracked brands mentioned earlier.
      positionTotal:
        sql<number>`COALESCE(SUM(CASE WHEN ${ranked} THEN 1 + (SELECT count(*) FROM ai_matches m2 WHERE m2.observation_id = ${aiObservations.id} AND m2.first_mention IS NOT NULL AND m2.first_mention < ${aiMatches.firstMention}) ELSE 0 END), 0)`.mapWith(
          Number,
        ),
      positionCount: count(ranked),
      positive: count(
        sql`${mentioned} AND ${aiMatchAssessments.sentiment} = 'positive'`,
      ),
      neutral: count(
        sql`${mentioned} AND ${aiMatchAssessments.sentiment} = 'neutral'`,
      ),
      negative: count(
        sql`${mentioned} AND ${aiMatchAssessments.sentiment} = 'negative'`,
      ),
      unassessed: count(
        sql`${mentioned} AND ${aiMatchAssessments.matchId} IS NULL`,
      ),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .leftJoin(
      aiMatches,
      and(
        eq(aiMatches.observationId, aiObservations.id),
        eq(aiMatches.own, true),
      ),
    )
    .leftJoin(aiMatchAssessments, eq(aiMatchAssessments.matchId, aiMatches.id))
    .where(and(...windowFilters(input)))
    .groupBy(
      aiObservations.promptId,
      aiObservations.engine,
      aiPrompts.topic,
      aiPrompts.text,
    );
}

/** Per tracked brand (domain) in the window: answered collections and mentions. */
export async function getBrandVisibilityTallies(input: MetricWindow) {
  return db
    .select({
      domain: aiMatches.domain,
      own: aiMatches.own,
      answered: count(answered),
      mentions: count(sql`${answered} AND ${aiMatches.mentioned}`),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .innerJoin(aiMatches, eq(aiMatches.observationId, aiObservations.id))
    .where(and(...windowFilters(input)))
    .groupBy(aiMatches.domain, aiMatches.own);
}

/**
 * Per (prompt, brand) answered collections and mentions in the window, with the
 * same filters and answered rule as getBrandVisibilityTallies. Each answer
 * counts once per brand, even if it has several ai_matches rows.
 *
 * Rate = mentions / answered. Rows come from ai_matches, so a brand with no
 * row for a prompt was never tracked there. Own-brand rate for a prompt: find
 * the row with own = true. A row with mentions 0 and answered > 0 is a real 0.
 * No own row, or answered 0, means unknown (no rate), not 0.
 */
export async function getPromptBrandTallies(input: MetricWindow) {
  const distinctAnswers = (condition: ReturnType<typeof sql>) =>
    sql<number>`COUNT(DISTINCT CASE WHEN ${condition} THEN ${aiObservations.id} END)`.mapWith(
      Number,
    );
  return db
    .select({
      promptId: aiObservations.promptId,
      domain: aiMatches.domain,
      own: aiMatches.own,
      answered: distinctAnswers(answered),
      mentions: distinctAnswers(sql`${answered} AND ${aiMatches.mentioned}`),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .innerJoin(aiMatches, eq(aiMatches.observationId, aiObservations.id))
    .where(and(...windowFilters(input)))
    .groupBy(aiObservations.promptId, aiMatches.domain, aiMatches.own);
}

/** The engines of the answers getPromptBrandTallies counts for the own brand. */
export async function listPromptAnswerEngines(input: MetricWindow) {
  return db
    .selectDistinct({
      promptId: aiObservations.promptId,
      engine: aiObservations.engine,
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .innerJoin(aiMatches, eq(aiMatches.observationId, aiObservations.id))
    .where(and(...windowFilters(input), eq(aiMatches.own, true), answered));
}

/** Finished runs started in the window, for the "N runs" caption. */
export async function countWindowRuns(input: MetricWindow) {
  const [row] = await db
    .select({ runs: countDistinct(aiRuns.id).mapWith(Number) })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...windowFilters(input)));
  return row?.runs ?? 0;
}

export async function listPromptLabels(projectId: string, promptIds: string[]) {
  const rows = [];
  for (let offset = 0; offset < promptIds.length; offset += 80) {
    rows.push(
      ...(await db
        .select({
          id: aiPrompts.id,
          text: aiPrompts.text,
          topic: aiPrompts.topic,
        })
        .from(aiPrompts)
        .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
        .where(
          and(
            eq(aiTrackers.projectId, projectId),
            inArray(aiPrompts.id, promptIds.slice(offset, offset + 80)),
          ),
        )),
    );
  }
  return rows;
}
