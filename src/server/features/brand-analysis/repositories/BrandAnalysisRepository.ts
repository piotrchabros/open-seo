/* eslint-disable max-lines -- one repository for the brand analysis tables: runs, topics, evidence and statements */
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  notInArray,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { runBatch } from "@/db/runBatch";
import {
  aiMatchAssessments,
  aiMatches,
  aiObservations,
  aiPrompts,
  aiRuns,
  brandAnalysisEvidence,
  brandAnalysisRuns,
  brandAnalysisStatements,
  brandAnalysisTopics,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type { ErrorCode } from "@/shared/error-codes";
import type { BrandGapEvidenceAnswer } from "@/types/schemas/brandAnalysis";

type TopicInput = Omit<typeof brandAnalysisTopics.$inferInsert, "runId"> & {
  evidence: string[];
};

type StatementInput = {
  id: string;
  observationId: string;
  statement: string;
  conflictsWith: string;
  explanation: string;
};

const runIdsOfProject = (projectId: string) =>
  db
    .select({ id: brandAnalysisRuns.id })
    .from(brandAnalysisRuns)
    .where(eq(brandAnalysisRuns.projectId, projectId));

// Same scope as the AI visibility metrics: windows filter on the run's
// created_at, never an observation's collected_at, which is null until an
// answer lands. Branded prompts and runs still in flight are not counted.
function windowFilters(projectId: string, start: string, end: string) {
  return [
    eq(aiRuns.projectId, projectId),
    gte(aiRuns.createdAt, start),
    lt(aiRuns.createdAt, end),
    notInArray(aiRuns.status, ["queued", "running"]),
    eq(aiObservations.branded, false),
    eq(aiObservations.status, "completed"),
    isNotNull(aiObservations.answerMarkdown),
  ];
}

const RUN_NOT_FOUND = "Brand analysis run not found in this project.";

async function assertRunOwned(projectId: string, runId: string) {
  const [owned] = await db
    .select({ id: brandAnalysisRuns.id })
    .from(brandAnalysisRuns)
    .where(
      and(
        eq(brandAnalysisRuns.id, runId),
        eq(brandAnalysisRuns.projectId, projectId),
      ),
    )
    .limit(1);
  if (!owned) throw new AppError("NOT_FOUND", RUN_NOT_FOUND);
}

async function createRun(run: {
  id: string;
  projectId: string;
  windowStart: string;
  windowEnd: string;
  createdBy: string;
  createdAt: string;
}) {
  try {
    await db.insert(brandAnalysisRuns).values(run);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError(
        "CONFLICT",
        "An analysis is already running for this project.",
      );
    }
    throw error;
  }
}

/** Moves a queued run to running; null when it is missing or already started. */
async function markRunning(projectId: string, runId: string) {
  const [run] = await db
    .update(brandAnalysisRuns)
    .set({ status: "running" })
    .where(
      and(
        eq(brandAnalysisRuns.id, runId),
        eq(brandAnalysisRuns.projectId, projectId),
        eq(brandAnalysisRuns.status, "queued"),
      ),
    )
    .returning({
      windowStart: brandAnalysisRuns.windowStart,
      windowEnd: brandAnalysisRuns.windowEnd,
    });
  return run ?? null;
}

/** Answered, unbranded answers in [start, end) and the topics they cover. */
async function countWindowAnswers(
  projectId: string,
  start: string,
  end: string,
) {
  const [row] = await db
    .select({
      answers: count(),
      topics: countDistinct(aiPrompts.topic),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...windowFilters(projectId, start, end)));
  return { answers: row?.answers ?? 0, topics: row?.topics ?? 0 };
}

const evidenceAnswerColumns = {
  observationId: aiObservations.id,
  promptId: aiObservations.promptId,
  prompt: aiPrompts.text,
  engine: aiObservations.engine,
  collectedAt: aiObservations.collectedAt,
  answerMarkdown: aiObservations.answerMarkdown,
};

async function getAnswers(
  projectId: string,
  observationIds: string[],
): Promise<BrandGapEvidenceAnswer[]> {
  const rows: BrandGapEvidenceAnswer[] = [];
  for (const ids of chunk(observationIds, 80)) {
    rows.push(
      ...(await db
        .select(evidenceAnswerColumns)
        .from(aiObservations)
        .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
        .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
        .where(
          and(eq(aiRuns.projectId, projectId), inArray(aiObservations.id, ids)),
        )),
    );
  }
  return rows;
}

/** Replaces the run's topics and their evidence atomically. */
async function saveTopics(
  projectId: string,
  runId: string,
  topics: TopicInput[],
) {
  await assertRunOwned(projectId, runId);
  const evidence = topics.flatMap((t) =>
    t.evidence.map((observationId) => ({ topicId: t.id, observationId })),
  );
  await runBatch((tx) => [
    // Explicit: libsql in tests does not enforce the FK cascade.
    tx
      .delete(brandAnalysisEvidence)
      .where(
        inArray(
          brandAnalysisEvidence.topicId,
          tx
            .select({ id: brandAnalysisTopics.id })
            .from(brandAnalysisTopics)
            .where(eq(brandAnalysisTopics.runId, runId)),
        ),
      ),
    tx.delete(brandAnalysisTopics).where(eq(brandAnalysisTopics.runId, runId)),
    // 11 bound parameters per row, 8 rows: under D1's 100 limit.
    ...chunk(topics, 8).map((rows) =>
      tx
        .insert(brandAnalysisTopics)
        .values(rows.map(({ evidence: _evidence, ...t }) => ({ ...t, runId }))),
    ),
    // 2 bound parameters per row, 40 rows: under D1's 100 limit.
    ...chunk(evidence, 40).map((rows) =>
      tx.insert(brandAnalysisEvidence).values(rows),
    ),
  ]);
}

/** Replaces the run's contradicting statements atomically. */
async function saveStatements(
  projectId: string,
  runId: string,
  rows: StatementInput[],
) {
  await assertRunOwned(projectId, runId);
  await runBatch((tx) => [
    tx
      .delete(brandAnalysisStatements)
      .where(eq(brandAnalysisStatements.runId, runId)),
    // 6 bound parameters per row, 15 rows: under D1's 100 limit.
    ...chunk(rows, 15).map((part) =>
      tx
        .insert(brandAnalysisStatements)
        .values(part.map((r) => ({ ...r, runId }))),
    ),
  ]);
}

async function completeRun(
  projectId: string,
  runId: string,
  patch: {
    status: "completed" | "failed";
    answersAnalysed: number | null;
    completedAt: string;
    consistencyAudited?: boolean;
    error?: ErrorCode;
  },
) {
  const rows = await db
    .update(brandAnalysisRuns)
    .set(patch)
    .where(
      and(
        eq(brandAnalysisRuns.id, runId),
        eq(brandAnalysisRuns.projectId, projectId),
        inArray(brandAnalysisRuns.status, ["queued", "running"]),
      ),
    )
    .returning({ id: brandAnalysisRuns.id });
  return rows.length > 0;
}

/** Newest first, with the number of topics per gap severity. */
async function listRuns(projectId: string, limit = 30) {
  const bucket = (condition: ReturnType<typeof sql>) =>
    sql<number>`COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`.mapWith(
      Number,
    );
  return db
    .select({
      id: brandAnalysisRuns.id,
      status: brandAnalysisRuns.status,
      windowStart: brandAnalysisRuns.windowStart,
      windowEnd: brandAnalysisRuns.windowEnd,
      answersAnalysed: brandAnalysisRuns.answersAnalysed,
      createdAt: brandAnalysisRuns.createdAt,
      completedAt: brandAnalysisRuns.completedAt,
      consistencyAudited: brandAnalysisRuns.consistencyAudited,
      error: brandAnalysisRuns.error,
      critical: bucket(sql`${brandAnalysisTopics.gapPct} > 66`),
      moderate: bucket(sql`${brandAnalysisTopics.gapPct} BETWEEN 33 AND 66`),
      low: bucket(sql`${brandAnalysisTopics.gapPct} BETWEEN 1 AND 32`),
    })
    .from(brandAnalysisRuns)
    .leftJoin(
      brandAnalysisTopics,
      eq(brandAnalysisTopics.runId, brandAnalysisRuns.id),
    )
    .where(eq(brandAnalysisRuns.projectId, projectId))
    .groupBy(brandAnalysisRuns.id)
    .orderBy(desc(brandAnalysisRuns.createdAt))
    .limit(limit);
}

async function getRun(projectId: string, runId: string) {
  const [run] = await db
    .select()
    .from(brandAnalysisRuns)
    .where(
      and(
        eq(brandAnalysisRuns.id, runId),
        eq(brandAnalysisRuns.projectId, projectId),
      ),
    )
    .limit(1);
  return run ?? null;
}

/** Largest gap first, with how many answers back each topic. */
async function listTopics(projectId: string, runId: string) {
  return db
    .select({
      id: brandAnalysisTopics.id,
      topic: brandAnalysisTopics.topic,
      promptCount: brandAnalysisTopics.promptCount,
      leaderName: brandAnalysisTopics.leaderName,
      leaderDomain: brandAnalysisTopics.leaderDomain,
      leaderEngines: brandAnalysisTopics.leaderEngines,
      enginesTotal: brandAnalysisTopics.enginesTotal,
      leaderAvgPosition: brandAnalysisTopics.leaderAvgPosition,
      gapPct: brandAnalysisTopics.gapPct,
      whyLeaderWins: brandAnalysisTopics.whyLeaderWins,
      whyWeMiss: brandAnalysisTopics.whyWeMiss,
      evidenceCount: count(brandAnalysisEvidence.observationId),
    })
    .from(brandAnalysisTopics)
    .leftJoin(
      brandAnalysisEvidence,
      eq(brandAnalysisEvidence.topicId, brandAnalysisTopics.id),
    )
    .where(
      and(
        eq(brandAnalysisTopics.runId, runId),
        inArray(brandAnalysisTopics.runId, runIdsOfProject(projectId)),
      ),
    )
    .groupBy(brandAnalysisTopics.id)
    .orderBy(desc(brandAnalysisTopics.gapPct), brandAnalysisTopics.topic);
}

async function listStatements(projectId: string, runId: string) {
  return db
    .select({
      id: brandAnalysisStatements.id,
      observationId: brandAnalysisStatements.observationId,
      promptId: aiObservations.promptId,
      engine: aiObservations.engine,
      prompt: aiPrompts.text,
      statement: brandAnalysisStatements.statement,
      conflictsWith: brandAnalysisStatements.conflictsWith,
      explanation: brandAnalysisStatements.explanation,
    })
    .from(brandAnalysisStatements)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, brandAnalysisStatements.observationId),
    )
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(
      and(
        eq(brandAnalysisStatements.runId, runId),
        inArray(brandAnalysisStatements.runId, runIdsOfProject(projectId)),
      ),
    );
}

/** One statement of this project's runs, as stored; null when it is not this project's. */
async function getStatement(projectId: string, id: string) {
  const [row] = await db
    .select({
      id: brandAnalysisStatements.id,
      observationId: brandAnalysisStatements.observationId,
      promptId: aiObservations.promptId,
      statement: brandAnalysisStatements.statement,
      conflictsWith: brandAnalysisStatements.conflictsWith,
      explanation: brandAnalysisStatements.explanation,
    })
    .from(brandAnalysisStatements)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, brandAnalysisStatements.observationId),
    )
    .where(
      and(
        eq(brandAnalysisStatements.id, id),
        inArray(brandAnalysisStatements.runId, runIdsOfProject(projectId)),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The answers a topic was built from; empty when it is not this project's. */
async function getEvidence(
  projectId: string,
  topicId: string,
): Promise<BrandGapEvidenceAnswer[]> {
  return db
    .select(evidenceAnswerColumns)
    .from(brandAnalysisEvidence)
    .innerJoin(
      brandAnalysisTopics,
      eq(brandAnalysisTopics.id, brandAnalysisEvidence.topicId),
    )
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, brandAnalysisEvidence.observationId),
    )
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(
      and(
        eq(brandAnalysisEvidence.topicId, topicId),
        inArray(brandAnalysisTopics.runId, runIdsOfProject(projectId)),
      ),
    )
    .orderBy(aiObservations.collectedAt, aiObservations.id);
}

/** The answer's match for the project's own brand. */
const ownMatch = and(
  eq(aiMatches.observationId, aiObservations.id),
  eq(aiMatches.own, true),
);

// A boolean column is used bare as a condition: it is 0/1 in SQLite and a
// real boolean in Postgres, and `col = 1` fails on the latter.
const ownMentionsIn = (projectId: string, start: string, end: string) =>
  and(...windowFilters(projectId, start, end), sql`${aiMatches.mentioned}`);

/** Own-brand mention counts per sentiment and UTC day; [] when none. */
async function getSentimentTrend(
  projectId: string,
  start: string,
  end: string,
) {
  const day = sql<string>`substr(${aiRuns.createdAt}, 1, 10)`;
  const sentiment = (value: "positive" | "neutral" | "negative") =>
    sql<number>`COALESCE(SUM(CASE WHEN ${aiMatchAssessments.sentiment} = ${value} THEN 1 ELSE 0 END), 0)`.mapWith(
      Number,
    );
  return db
    .select({
      day,
      positive: sentiment("positive"),
      neutral: sentiment("neutral"),
      negative: sentiment("negative"),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiMatches, ownMatch)
    .innerJoin(aiMatchAssessments, eq(aiMatchAssessments.matchId, aiMatches.id))
    .where(ownMentionsIn(projectId, start, end))
    .groupBy(day)
    .orderBy(day);
}

/** Whether any answer in [start, end) names the project's own brand. */
async function hasOwnMention(projectId: string, start: string, end: string) {
  const [row] = await db
    .select({ id: aiMatches.id })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiMatches, ownMatch)
    .where(ownMentionsIn(projectId, start, end))
    .limit(1);
  return row !== undefined;
}

export const BrandAnalysisRepository = {
  createRun,
  markRunning,
  countWindowAnswers,
  getAnswers,
  saveTopics,
  saveStatements,
  completeRun,
  listRuns,
  getRun,
  listTopics,
  listStatements,
  getStatement,
  getEvidence,
  getSentimentTrend,
  hasOwnMention,
};
