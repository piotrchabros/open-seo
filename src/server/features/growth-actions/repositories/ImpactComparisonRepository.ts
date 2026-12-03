import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNull,
  lte,
  notExists,
  sql,
} from "drizzle-orm";
import { chunk, groupBy, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  growthActionBaselines,
  growthActionMeasurements,
  growthActions,
  growthActionTargets,
  projects,
} from "@/db/schema";

type Measurement = typeof growthActionMeasurements.$inferSelect;

/** The values of one measurement once its after window has been read. */
export type Comparison = Pick<
  Measurement,
  | "id"
  | "baselineId"
  | "beforeValue"
  | "beforeSample"
  | "afterValue"
  | "afterSample"
  | "reason"
> & { status: "compared" | "not_enough_data" };

// D1 caps a statement at 100 bound parameters; the lock and each update stay far below.
const COMPARISONS_PER_BATCH = 45;

export function hasNoMeasurement() {
  return notExists(
    db
      .select({ id: growthActionMeasurements.id })
      .from(growthActionMeasurements)
      .where(eq(growthActionMeasurements.baselineId, growthActionBaselines.id)),
  );
}

/** A pending measurement that has come due, for any baseline. */
export function hasDueMeasurement(now: string) {
  return exists(
    db
      .select({ id: growthActionMeasurements.id })
      .from(growthActionMeasurements)
      .where(
        and(
          eq(growthActionMeasurements.baselineId, growthActionBaselines.id),
          eq(growthActionMeasurements.status, "pending"),
          lte(growthActionMeasurements.dueAt, now),
        ),
      ),
  );
}

/** A done action with a compared measurement; joins actions and baselines. */
export function awaitsMeasuredStatus() {
  return and(
    eq(growthActions.status, "done"),
    isNull(growthActionBaselines.supersededAt),
    exists(
      db
        .select({ id: growthActionMeasurements.id })
        .from(growthActionMeasurements)
        .where(
          and(
            eq(growthActionMeasurements.baselineId, growthActionBaselines.id),
            eq(growthActionMeasurements.status, "compared"),
          ),
        ),
    ),
  );
}

/** Due pending rows of the project's current baselines, oldest completion first. */
async function listDue(projectId: string, now: string) {
  const m = growthActionMeasurements;
  const b = growthActionBaselines;
  const t = growthActionTargets;
  return db
    .select({
      ...getTableColumns(m),
      doneAt: b.doneAt,
      searchFinalizedAt: b.searchFinalizedAt,
      actionStatus: growthActions.status,
      projectDomain: projects.domain,
      targetKind: t.kind,
      promptId: t.promptId,
      keyword: t.keyword,
    })
    .from(m)
    .innerJoin(b, eq(b.id, m.baselineId))
    .innerJoin(growthActions, eq(growthActions.id, b.actionId))
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .leftJoin(t, eq(t.id, m.targetId))
    .where(
      and(
        eq(growthActions.projectId, projectId),
        isNull(b.supersededAt),
        eq(m.status, "pending"),
        lte(m.dueAt, now),
      ),
    )
    .orderBy(
      asc(b.doneAt),
      asc(m.baselineId),
      asc(m.targetKey),
      asc(m.weeks),
      asc(m.metric),
    );
}

/**
 * Writes the outcome of due rows, one batch per baseline and chunk. Only rows
 * still pending under the baseline's open version change, so a repeat or a
 * concurrent completion writes nothing.
 */
async function saveComparisons(
  projectId: string,
  rows: Comparison[],
  now: string,
): Promise<void> {
  const b = growthActionBaselines;
  const m = growthActionMeasurements;
  const byBaseline = groupBy(rows, (row) => row.baselineId);
  for (const [baselineId, group] of Object.entries(byBaseline)) {
    const isOpen = and(
      eq(b.id, baselineId),
      isNull(b.supersededAt),
      inArray(
        b.actionId,
        db
          .select({ id: growthActions.id })
          .from(growthActions)
          .where(eq(growthActions.projectId, projectId)),
      ),
    );
    const sorted = sortBy(group, (row) => row.id);
    for (const part of chunk(sorted, COMPARISONS_PER_BATCH)) {
      await runBatch((tx) => [
        // A no-op write that takes the same lock as `saveMeasurements`.
        tx
          .update(b)
          .set({ doneAt: sql`${b.doneAt}` })
          .where(isOpen),
        ...part.map((row) =>
          tx
            .update(m)
            .set({
              beforeValue: row.beforeValue,
              beforeSample: row.beforeSample,
              afterValue: row.afterValue,
              afterSample: row.afterSample,
              status: row.status,
              reason: row.reason,
              measuredAt: now,
            })
            .where(
              and(
                eq(m.id, row.id),
                eq(m.status, "pending"),
                inArray(
                  m.baselineId,
                  tx.select({ id: b.id }).from(b).where(isOpen),
                ),
              ),
            ),
        ),
      ]);
    }
  }
}

/** Done actions whose current baseline has a compared measurement. */
async function listToMeasure(projectId: string) {
  // An action has at most one baseline that is not superseded.
  return db
    .select(getTableColumns(growthActions))
    .from(growthActions)
    .innerJoin(
      growthActionBaselines,
      eq(growthActionBaselines.actionId, growthActions.id),
    )
    .where(and(eq(growthActions.projectId, projectId), awaitsMeasuredStatus()));
}

/** Every measurement of the project, superseded baselines included. */
async function listRows(projectId: string, actionId?: string) {
  const m = growthActionMeasurements;
  const b = growthActionBaselines;
  return db
    .select({
      ...getTableColumns(m),
      doneAt: b.doneAt,
      supersededAt: b.supersededAt,
      searchFinalizedAt: b.searchFinalizedAt,
      targetKind: growthActionTargets.kind,
      promptId: growthActionTargets.promptId,
      actionId: growthActions.id,
      actionTitle: growthActions.title,
      actionType: growthActions.type,
      actionStatus: growthActions.status,
    })
    .from(m)
    .innerJoin(b, eq(b.id, m.baselineId))
    .innerJoin(growthActions, eq(growthActions.id, b.actionId))
    .leftJoin(growthActionTargets, eq(growthActionTargets.id, m.targetId))
    .where(
      and(
        eq(growthActions.projectId, projectId),
        actionId ? eq(growthActions.id, actionId) : undefined,
      ),
    )
    .orderBy(
      desc(b.doneAt),
      asc(m.baselineId),
      asc(m.targetKey),
      asc(m.metric),
      asc(m.weeks),
    );
}

/**
 * Completions with nothing to measure: no measurement and no target. One whose
 * capture failed has targets, and the daily run repairs it.
 */
async function listWithoutTargets(projectId: string, actionId?: string) {
  const b = growthActionBaselines;
  return db
    .select({
      baselineId: b.id,
      doneAt: b.doneAt,
      supersededAt: b.supersededAt,
      actionId: growthActions.id,
      actionTitle: growthActions.title,
      actionType: growthActions.type,
      actionStatus: growthActions.status,
    })
    .from(b)
    .innerJoin(growthActions, eq(growthActions.id, b.actionId))
    .where(
      and(
        eq(growthActions.projectId, projectId),
        actionId ? eq(growthActions.id, actionId) : undefined,
        hasNoMeasurement(),
        notExists(
          db
            .select({ id: growthActionTargets.id })
            .from(growthActionTargets)
            .where(eq(growthActionTargets.actionId, b.actionId)),
        ),
      ),
    )
    .orderBy(desc(b.doneAt), asc(b.id));
}

export const ImpactComparisonRepository = {
  listDue,
  saveComparisons,
  listToMeasure,
  listRows,
  listWithoutTargets,
};
