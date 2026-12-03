import { and, eq, exists, inArray, sql } from "drizzle-orm";
import { chunk, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  growthActionEvents,
  growthActions,
  growthActionSources,
} from "@/db/schema";
import type { ActionPlan } from "@/server/features/growth-actions/types";
import type { GrowthActionType } from "@/types/schemas/growthActions";
import {
  IDS_PER_STATEMENT,
  saveDetails,
  STATEMENTS_PER_BATCH,
} from "./growthActionDetailWrites";
import {
  insertActions,
  insertEvent,
  insertSource,
} from "./growthActionInserts";
import {
  getActionDetail,
  inProject,
  listActions,
  listEvidence,
  listSources,
  listTargets,
} from "./growthActionReads";
import {
  atEvent,
  sourceWriteStatements,
  type Tx,
} from "./growthActionSourceWrites";
import { recheckWrites } from "./growthActionRecheckWrites";
import { baselineStatements } from "./ImpactRepository";

// Leaves room for every field an edit can set.
const IDS_PER_UPDATE = 80;

function planStatements(
  tx: Tx,
  projectId: string,
  plan: ActionPlan,
  now: string,
): Promise<unknown>[] {
  const { action, patch, status } = plan;
  const guardEventId = status?.eventId ?? action.lastEventId;
  const current = tx
    .select({ id: growthActions.id })
    .from(growthActions)
    .where(atEvent(action.id, guardEventId));
  // Built on demand: drizzle rejects an update that sets nothing.
  const updateAction = () =>
    tx
      .update(growthActions)
      .set({
        ...patch,
        // An item is claimed only while the action has none.
        contentItemId: patch.contentItemId
          ? sql`CASE WHEN ${growthActions.contentItemId} IS NULL THEN ${patch.contentItemId} ELSE ${growthActions.contentItemId} END`
          : undefined,
        ...(status && {
          status: status.to,
          lastEventId: status.eventId,
        }),
      })
      .where(
        // A newer event means the plan was made from a stale action.
        and(inProject(projectId), atEvent(action.id, action.lastEventId)),
      );
  return [
    ...(status || Object.keys(patch).length > 0 ? [updateAction()] : []),
    ...(status
      ? [
          insertEvent(tx, {
            id: status.eventId,
            actionId: action.id,
            fromStatus: action.status,
            actor: status.actor,
            reason: status.reason,
            note: status.note,
            createdAt: now,
          }),
        ]
      : []),
    ...sortBy(plan.sourceUpdates, (row) => row.id).map(({ id, set }) =>
      tx
        .update(growthActionSources)
        .set(set)
        .where(
          and(
            eq(growthActionSources.id, id),
            eq(growthActionSources.actionId, action.id),
            exists(current),
          ),
        ),
    ),
    ...sortBy(plan.newSources, (row) => row.sourceKey).map((source) =>
      insertSource(tx, action.id, guardEventId, source),
    ),
    // Last, so they also reach the sources inserted above.
    ...(plan.sourceWrite
      ? sourceWriteStatements(tx, {
          projectId,
          actionId: action.id,
          eventId: guardEventId,
          write: plan.sourceWrite,
          now,
        })
      : []),
    ...(status?.to === "done"
      ? baselineStatements(tx, {
          actionId: action.id,
          eventId: status.eventId,
          now,
        })
      : []),
  ];
}

/** Groups plans into batches of about 50 statements; a plan is never split. */
function batchPlans(plans: ActionPlan[]): ActionPlan[][] {
  const batches: ActionPlan[][] = [];
  let size = Infinity;
  for (const plan of sortBy(plans, (row) => row.action.id)) {
    const { status, sourceUpdates, newSources, sourceWrite } = plan;
    // The action update and its event, plus three for a completion's baseline;
    // one statement per source, and two per recommendation written back.
    const statements =
      (status?.to === "done" ? 5 : 2) +
      sourceUpdates.length +
      newSources.length +
      2 * (sourceWrite?.contentIds.length ?? 0) +
      2 * (sourceWrite?.schemaIds.length ?? 0);
    if (size + statements > STATEMENTS_PER_BATCH) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)?.push(plan);
    size += statements;
  }
  return batches;
}

/**
 * Writes the plans and returns the ids whose status change lost to a
 * concurrent one; nothing of such a plan is written. A plan won if its event
 * exists, even when a later change has already moved the action on.
 */
async function applyPlans(
  projectId: string,
  plans: ActionPlan[],
  now: string,
): Promise<string[]> {
  for (const batch of batchPlans(plans)) {
    await runBatch((tx) =>
      batch.flatMap((plan) => planStatements(tx, projectId, plan, now)),
    );
  }
  const lost = new Map(
    plans.flatMap(({ action, status }) =>
      status ? [[status.eventId, action.id] as const] : [],
    ),
  );
  for (const ids of chunk([...lost.keys()], IDS_PER_STATEMENT)) {
    const rows = await db
      .select({ id: growthActionEvents.id })
      .from(growthActionEvents)
      .innerJoin(
        growthActions,
        eq(growthActions.id, growthActionEvents.actionId),
      )
      .where(and(inProject(projectId), inArray(growthActionEvents.id, ids)));
    for (const row of rows) lost.delete(row.id);
  }
  return [...lost.values()];
}

/**
 * Sets the same fields, `updatedAt` included, on each of the project's actions
 * and returns the ids it found, only those of `type` when it is set. The last
 * write wins. Status changes go through `applyPlans`.
 */
async function updateFields(
  projectId: string,
  ids: string[],
  set: ActionPlan["patch"],
  type?: GrowthActionType,
): Promise<string[]> {
  const updated: string[] = [];
  for (const part of chunk(ids, IDS_PER_UPDATE)) {
    const rows = await db
      .update(growthActions)
      .set(set)
      .where(
        and(
          inProject(projectId),
          inArray(growthActions.id, part),
          type ? eq(growthActions.type, type) : undefined,
        ),
      )
      .returning({ id: growthActions.id });
    updated.push(...rows.map((row) => row.id));
  }
  return updated;
}

export const GrowthActionRepository = {
  listActions,
  listSources,
  listTargets,
  listEvidence,
  getActionDetail,
  insertActions,
  applyPlans,
  updateFields,
  saveDetails,
  ...recheckWrites,
};
