import { and, asc, desc, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { runBatch } from "@/db/runBatch";
import {
  growthActions,
  growthAnalyses,
  growthAnalysisActions,
  growthAnalysisInputs,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type {
  AnalysisInput,
  AnalysisSource,
  AnalysisTextSource,
  GrowthAnalysisAction,
} from "@/types/schemas/growthAnalysis";

type Run = typeof growthAnalyses.$inferSelect;
type NewRun = typeof growthAnalyses.$inferInsert;
type AnalysisLink = Omit<
  GrowthAnalysisAction,
  "status" | "type" | "reason" | "effort" | "smallSample" | "returnReason"
>;
type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

const runs = growthAnalyses;
const inputs = growthAnalysisInputs;
const links = growthAnalysisActions;

const ofRun = (projectId: string, id: string) =>
  and(eq(runs.projectId, projectId), eq(runs.id, id));

/** The run while this workflow instance owns it; a resume replaces the instance. */
const ownedRun = (projectId: string, id: string, instanceId: string) =>
  and(
    ofRun(projectId, id),
    eq(runs.instanceId, instanceId),
    inArray(runs.status, ["queued", "running"]),
  );

/**
 * First statement of a batch: on Postgres it keeps a takeover or resume out
 * until the batch commits, so every guard after it gives the same answer.
 */
const lockRun = (tx: Tx, projectId: string, id: string, instanceId: string) =>
  tx
    .update(runs)
    .set({ instanceId })
    .where(ownedRun(projectId, id, instanceId));

/** Bound values in a SELECT list, which Postgres cannot type from a column. */
function textValue<T extends string | null>(value: T) {
  // Drizzle wants an alias; nothing refers to it, so every column shares one.
  return sql<T>`cast(${value} as text)`.as("value");
}
function integerValue<T extends number | null>(value: T) {
  return sql<T>`cast(${value} as integer)`.as("value");
}

async function conflictWithActive(projectId: string): Promise<AppError> {
  const active = await getActive(projectId);
  return new AppError(
    "CONFLICT",
    `A growth analysis is already running (${active?.id ?? "unknown"}).`,
  );
}

async function createRun(row: NewRun): Promise<void> {
  try {
    await db.insert(runs).values(row);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw await conflictWithActive(row.projectId);
  }
}

async function getActive(projectId: string): Promise<Run | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.projectId, projectId),
        inArray(runs.status, ["queued", "running"]),
      ),
    );
  return row ?? null;
}

async function get(projectId: string, id: string): Promise<Run | null> {
  const [row] = await db.select().from(runs).where(ofRun(projectId, id));
  return row ?? null;
}

/** Newest first. */
function list(projectId: string, limit: number): Promise<Run[]> {
  return db
    .select()
    .from(runs)
    .where(eq(runs.projectId, projectId))
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(limit);
}

/** interrupted to queued under a new instance; false when it is not interrupted. */
async function requeue(
  projectId: string,
  id: string,
  attempt: {
    instanceId: string;
    startedAt: string;
    capUsd: number;
    estimatedCostUsd: number;
  },
): Promise<boolean> {
  try {
    const rows = await db
      .update(runs)
      .set({
        ...attempt,
        status: "queued",
        error: null,
        completedAt: null,
        partialReason: null,
      })
      .where(and(ofRun(projectId, id), eq(runs.status, "interrupted")))
      .returning({ id: runs.id });
    return rows.length > 0;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw await conflictWithActive(projectId);
  }
}

/** queued to running; null when this instance has no queued run. */
async function markRunning(
  projectId: string,
  id: string,
  instanceId: string,
): Promise<Run | null> {
  const [row] = await db
    .update(runs)
    .set({ status: "running" })
    .where(and(ownedRun(projectId, id, instanceId), eq(runs.status, "queued")))
    .returning();
  return row ?? null;
}

/** Money spent is always recorded, whatever the run's status or instance. */
async function addCost(
  projectId: string,
  id: string,
  costUsd: number,
): Promise<void> {
  await db
    .update(runs)
    .set({ actualCostUsd: sql`${runs.actualCostUsd} + ${costUsd}` })
    .where(ofRun(projectId, id));
}

async function saveInput(
  projectId: string,
  id: string,
  instanceId: string,
  input: AnalysisInput,
): Promise<void> {
  // Keys must follow the table's column order. SQLite cannot parse
  // SELECT … ON CONFLICT without the WHERE.
  await db
    .insert(inputs)
    .select(
      db
        .select({
          analysisId: runs.id,
          source: textValue(input.source),
          status: textValue(input.status),
          rowCount: integerValue(input.rowCount),
          fromDate: textValue(input.fromDate),
          toDate: textValue(input.toDate),
        })
        .from(runs)
        .where(ownedRun(projectId, id, instanceId)),
    )
    .onConflictDoUpdate({
      target: [inputs.analysisId, inputs.source],
      set: {
        status: sql`excluded.status`,
        rowCount: sql`excluded.row_count`,
        fromDate: sql`excluded.from_date`,
        toDate: sql`excluded.to_date`,
      },
    });
}

/**
 * Replaces the run's ranked actions, at most 13 of them. Actions that are gone
 * or belong to another project are left out.
 */
async function saveLinks(
  projectId: string,
  id: string,
  instanceId: string,
  rows: AnalysisLink[],
): Promise<void> {
  const owned = ownedRun(projectId, id, instanceId);
  await runBatch((tx) => [
    lockRun(tx, projectId, id, instanceId),
    tx
      .delete(links)
      .where(
        inArray(
          links.analysisId,
          tx.select({ id: runs.id }).from(runs).where(owned),
        ),
      ),
    ...rows.map((row) =>
      // Keys must follow the table's column order.
      tx.insert(links).select(
        tx
          .select({
            analysisId: sql<string>`${runs.id}`.as("analysis_id"),
            actionId: sql<string>`${growthActions.id}`.as("action_id"),
            rank: integerValue(row.rank),
            topStep: integerValue(row.topStep),
            outcome: textValue(row.outcome),
            title: textValue(row.title),
            score: integerValue(row.score),
            opportunity: textValue(row.opportunity),
            textSource: textValue(row.textSource),
          })
          .from(runs)
          .innerJoin(growthActions, eq(growthActions.projectId, runs.projectId))
          .where(and(owned, eq(growthActions.id, row.actionId))),
      ),
    ),
  ]);
}

async function listInputs(
  projectId: string,
  id: string,
): Promise<AnalysisInput[]> {
  return db
    .select({
      source: inputs.source,
      status: inputs.status,
      rowCount: inputs.rowCount,
      fromDate: inputs.fromDate,
      toDate: inputs.toDate,
    })
    .from(inputs)
    .innerJoin(runs, eq(runs.id, inputs.analysisId))
    .where(ofRun(projectId, id));
}

/** The sources each of the project's runs used, one row per run and source. */
async function listUsedSources(
  projectId: string,
): Promise<{ analysisId: string; source: AnalysisSource }[]> {
  return db
    .select({ analysisId: inputs.analysisId, source: inputs.source })
    .from(inputs)
    .innerJoin(runs, eq(runs.id, inputs.analysisId))
    .where(and(eq(runs.projectId, projectId), eq(inputs.status, "used")));
}

/** By rank, each snapshot with the action's current status, type and live text. */
async function listLinks(
  projectId: string,
  id: string,
): Promise<GrowthAnalysisAction[]> {
  return db
    .select({
      actionId: links.actionId,
      rank: links.rank,
      topStep: links.topStep,
      outcome: links.outcome,
      title: links.title,
      score: links.score,
      opportunity: links.opportunity,
      textSource: links.textSource,
      status: growthActions.status,
      type: growthActions.type,
      reason: growthActions.reason,
      effort: growthActions.effort,
      smallSample: growthActions.smallSample,
      returnReason: growthActions.returnReason,
    })
    .from(links)
    .innerJoin(runs, eq(runs.id, links.analysisId))
    .innerJoin(
      growthActions,
      and(
        eq(growthActions.id, links.actionId),
        eq(growthActions.projectId, runs.projectId),
      ),
    )
    .where(ofRun(projectId, id))
    .orderBy(asc(links.rank));
}

/** Actions whose text a model wrote in any of the project's runs. */
async function listModelTextActionIds(projectId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ actionId: links.actionId })
    .from(links)
    .innerJoin(runs, eq(runs.id, links.analysisId))
    .where(and(eq(runs.projectId, projectId), eq(links.textSource, "model")));
  return rows.map((row) => row.actionId);
}

/**
 * Model text for the proposals of one call, at most 49. Skips an action that a
 * user has edited or decided on, and one that already has model text.
 */
async function saveTexts(
  projectId: string,
  id: string,
  instanceId: string,
  texts: { actionId: string; title: string; reason: string }[],
): Promise<void> {
  const owned = ownedRun(projectId, id, instanceId);
  const updatedAt = new Date().toISOString();
  await runBatch((tx) => [
    lockRun(tx, projectId, id, instanceId),
    ...texts.flatMap(({ actionId, title, reason }) => {
      const writable = and(
        eq(growthActions.id, actionId),
        eq(growthActions.projectId, projectId),
        eq(growthActions.origin, "analysis"),
        eq(growthActions.status, "proposed"),
        isNull(growthActions.textEditedAt),
      );
      const ruleLink = and(
        eq(links.analysisId, id),
        eq(links.actionId, actionId),
        eq(links.textSource, "rule"),
        exists(tx.select({ id: runs.id }).from(runs).where(owned)),
      );
      return [
        tx
          .update(growthActions)
          .set({ title, reason, updatedAt })
          .where(
            and(
              writable,
              exists(
                tx.select({ id: links.actionId }).from(links).where(ruleLink),
              ),
            ),
          ),
        // The update above leaves the action writable, so this matches the same rows.
        tx
          .update(links)
          .set({ title, textSource: "model" })
          .where(
            and(
              ruleLink,
              exists(
                tx
                  .select({ id: growthActions.id })
                  .from(growthActions)
                  .where(writable),
              ),
            ),
          ),
      ];
    }),
  ]);
}

async function saveSummary(
  projectId: string,
  id: string,
  instanceId: string,
  input: { summary: string; source: AnalysisTextSource },
): Promise<void> {
  await db
    .update(runs)
    .set({ summary: input.summary, summarySource: input.source })
    .where(ownedRun(projectId, id, instanceId));
}

/** Only the owning instance can finish its run; false when it no longer owns it. */
async function finish(
  projectId: string,
  id: string,
  instanceId: string,
  result: Pick<Run, "status" | "partialReason" | "error" | "completedAt">,
): Promise<boolean> {
  const rows = await db
    .update(runs)
    .set(result)
    .where(ownedRun(projectId, id, instanceId))
    .returning({ id: runs.id });
  return rows.length > 0;
}

export const GrowthAnalysisRepository = {
  createRun,
  getActive,
  get,
  list,
  requeue,
  markRunning,
  addCost,
  saveInput,
  saveLinks,
  listInputs,
  listUsedSources,
  listLinks,
  listModelTextActionIds,
  saveTexts,
  saveSummary,
  finish,
};
