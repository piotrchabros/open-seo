import { and, eq, inArray, isNull, isNotNull, or } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { executeInBatches } from "@/db/runBatch";
import {
  aiMatchAssessments,
  aiMatches,
  aiObservations,
  aiPrompts,
} from "@/db/schema";

/** Answered brand results in a run that name or cite the brand and have no assessment yet. */
function assessable(runId: string) {
  return and(
    eq(aiObservations.runId, runId),
    eq(aiObservations.status, "completed"),
    isNotNull(aiObservations.answerMarkdown),
    or(eq(aiMatches.mentioned, true), eq(aiMatches.cited, true)),
    isNull(aiMatchAssessments.matchId),
  );
}

export async function listAssessableObservationIds(runId: string) {
  const rows = await db
    .selectDistinct({ id: aiObservations.id })
    .from(aiObservations)
    .innerJoin(aiMatches, eq(aiMatches.observationId, aiObservations.id))
    .leftJoin(aiMatchAssessments, eq(aiMatchAssessments.matchId, aiMatches.id))
    .where(assessable(runId));
  return rows.map((row) => row.id);
}

/** One row per assessable brand result, with its answer and prompt. */
export async function getAssessableAnswers(
  runId: string,
  observationIds: string[],
) {
  const rows = [];
  for (const ids of chunk(observationIds, 80)) {
    rows.push(
      ...(await db
        .select({
          observationId: aiObservations.id,
          answerMarkdown: aiObservations.answerMarkdown,
          prompt: aiPrompts.text,
          engine: aiObservations.engine,
          matchId: aiMatches.id,
          name: aiMatches.name,
          domain: aiMatches.domain,
          own: aiMatches.own,
          mentioned: aiMatches.mentioned,
          cited: aiMatches.cited,
        })
        .from(aiObservations)
        .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
        .innerJoin(aiMatches, eq(aiMatches.observationId, aiObservations.id))
        .leftJoin(
          aiMatchAssessments,
          eq(aiMatchAssessments.matchId, aiMatches.id),
        )
        .where(and(assessable(runId), inArray(aiObservations.id, ids)))),
    );
  }
  return rows;
}

export async function saveMentionAssessments(
  rows: (typeof aiMatchAssessments.$inferInsert)[],
) {
  // A retried batch may save the same match again; the first one stands.
  await executeInBatches(rows, (tx, row) =>
    tx.insert(aiMatchAssessments).values(row).onConflictDoNothing(),
  );
}
