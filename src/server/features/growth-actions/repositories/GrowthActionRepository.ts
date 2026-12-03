import {
  and,
  asc,
  eq,
  exists,
  getTableColumns,
  inArray,
  sql,
  type Table,
} from "drizzle-orm";
import { chunk, mapValues, omit, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  growthActionEvents,
  growthActionEvidence,
  growthActions,
  growthActionSources,
  growthActionTargets,
} from "@/db/schema";
import type {
  ActionActor,
  ActionPlan,
  CandidateSource,
} from "@/server/features/growth-actions/types";
import type {
  ActionEventReason,
  GrowthActionStatus,
} from "@/types/schemas/growthActions";
import {
  atEvent,
  sourceWriteStatements,
  type Tx,
} from "./growthActionSourceWrites";
import { baselineStatements } from "./ImpactRepository";

export type NewAction = {
  /** `lastEventId` is the id its creation event gets. */
  action: typeof growthActions.$inferInsert;
  sources: CandidateSource[];
  actor: ActionActor;
  reason: ActionEventReason;
};

// D1 caps a statement at 100 bound parameters. Per row: an action binds up to
// 35 columns, a target 8 and evidence 15.
const IDS_PER_STATEMENT = 90;
// Leaves room for every field an edit can set.
const IDS_PER_UPDATE = 80;
const ACTIONS_PER_INSERT = 2;
const TARGETS_PER_INSERT = 12;
const EVIDENCE_PER_INSERT = 6;

const NEW_ACTIONS_PER_BATCH = 44;
const STATEMENTS_PER_BATCH = 50;

function inProject(projectId: string, actionId?: string) {
  return and(
    eq(growthActions.projectId, projectId),
    actionId === undefined ? undefined : eq(growthActions.id, actionId),
  );
}

// Each read covers the project, or one of its actions when `actionId` is set.
async function listActions(projectId: string, actionId?: string) {
  return db.select().from(growthActions).where(inProject(projectId, actionId));
}

async function listSources(projectId: string, actionId?: string) {
  return db
    .select(getTableColumns(growthActionSources))
    .from(growthActionSources)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionSources.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(growthActionSources.sourceKey));
}

async function listTargets(projectId: string, actionId?: string) {
  return db
    .select(getTableColumns(growthActionTargets))
    .from(growthActionTargets)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionTargets.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(growthActionTargets.targetKey));
}

async function listEvidence(projectId: string, actionId?: string) {
  const { position, evidenceKey } = growthActionEvidence;
  return db
    .select(getTableColumns(growthActionEvidence))
    .from(growthActionEvidence)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionEvidence.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(position), asc(evidenceKey));
}

async function listEvents(projectId: string, actionId: string) {
  const { createdAt, id } = growthActionEvents;
  return db
    .select(getTableColumns(growthActionEvents))
    .from(growthActionEvents)
    .innerJoin(growthActions, eq(growthActions.id, growthActionEvents.actionId))
    .where(inProject(projectId, actionId))
    .orderBy(asc(createdAt), asc(id));
}

async function getActionDetail(projectId: string, actionId: string) {
  const [[action], sources, targets, evidence, events] = await Promise.all([
    listActions(projectId, actionId),
    listSources(projectId, actionId),
    listTargets(projectId, actionId),
    listEvidence(projectId, actionId),
    listEvents(projectId, actionId),
  ]);
  return action ? { action, sources, targets, evidence, events } : null;
}

/** A bound value in a SELECT list, which Postgres cannot type from a column. */
function textValue<T extends string | null>(value: T) {
  // Drizzle wants an alias; nothing refers to it, so every column shares one.
  return sql<T>`cast(${value} as text)`.as("value");
}

/** Writes nothing when the action did not get this event as its latest one. */
function insertEvent(
  tx: Tx,
  event: {
    id: string;
    actionId: string;
    fromStatus: GrowthActionStatus | null;
    actor: ActionActor;
    reason: ActionEventReason;
    note: string | null;
    createdAt: string;
  },
) {
  // Keys must follow the table's column order.
  return tx.insert(growthActionEvents).select(
    tx
      .select({
        id: growthActions.lastEventId,
        actionId: growthActions.id,
        fromStatus: textValue(event.fromStatus),
        toStatus: growthActions.status,
        actorKind: textValue(event.actor.kind),
        actorUserId: textValue(event.actor.userId),
        actorLabel: textValue(event.actor.label),
        reason: textValue(event.reason),
        note: textValue(event.note),
        createdAt: textValue(event.createdAt),
      })
      .from(growthActions)
      .where(atEvent(event.actionId, event.id)),
  );
}

/** Writes nothing when the action is missing or has moved past `eventId`. */
function insertSource(
  tx: Tx,
  actionId: string,
  eventId: string,
  source: CandidateSource,
) {
  // Keys must follow the table's column order. SQLite cannot parse
  // SELECT … ON CONFLICT without the WHERE.
  return tx
    .insert(growthActionSources)
    .select(
      tx
        .select({
          id: textValue(crypto.randomUUID()),
          projectId: growthActions.projectId,
          actionId: growthActions.id,
          kind: textValue(source.kind),
          state: textValue(source.state),
          sourceKey: textValue(source.sourceKey),
          label: textValue(source.label),
          contentRecommendationId: textValue(source.contentRecommendationId),
          schemaRecommendationId: textValue(source.schemaRecommendationId),
          auditId: textValue(source.auditId),
          issueType: textValue(source.issueType),
          lastSeenAt: textValue(source.seenAt),
        })
        .from(growthActions)
        .where(atEvent(actionId, eventId)),
    )
    .onConflictDoNothing();
}

/**
 * Inserts each action with its creation event and sources. An action whose
 * `dedupe_key` a concurrent sync took first writes nothing at all. Every write
 * is sorted, so two syncs take their Postgres locks in the same order.
 */
async function insertActions(rows: NewAction[]): Promise<void> {
  const sorted = sortBy(rows, (row) => row.action.dedupeKey);
  for (const batch of chunk(sorted, NEW_ACTIONS_PER_BATCH)) {
    await runBatch((tx) => [
      ...chunk(batch, ACTIONS_PER_INSERT).map((part) =>
        tx
          .insert(growthActions)
          .values(part.map((row) => row.action))
          .onConflictDoNothing(),
      ),
      ...batch.map(({ action, actor, reason }) =>
        insertEvent(tx, {
          id: action.lastEventId,
          actionId: action.id,
          fromStatus: null,
          actor,
          reason,
          note: null,
          createdAt: action.createdAt,
        }),
      ),
      ...batch.flatMap(({ action, sources }) =>
        sortBy(sources, (source) => source.sourceKey).map((source) =>
          insertSource(tx, action.id, action.lastEventId, source),
        ),
      ),
    ]);
  }
}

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
 * and returns the ids it found. The last write wins. Status changes go through
 * `applyPlans`.
 */
async function updateFields(
  projectId: string,
  ids: string[],
  set: ActionPlan["patch"],
): Promise<string[]> {
  const updated: string[] = [];
  for (const part of chunk(ids, IDS_PER_UPDATE)) {
    const rows = await db
      .update(growthActions)
      .set(set)
      .where(and(inProject(projectId), inArray(growthActions.id, part)))
      .returning({ id: growthActions.id });
    updated.push(...rows.map((row) => row.id));
  }
  return updated;
}

/** An upsert's SET for every column but the ones that identify the row. */
function excluded(table: Table, identity: string[]) {
  return mapValues(
    omit(getTableColumns(table), identity),
    (column) => sql`excluded.${sql.identifier(column.name)}`,
  );
}

/** Upserts on the per-action keys; repeating any part of it is harmless. */
async function saveDetails(input: {
  targets: (typeof growthActionTargets.$inferInsert)[];
  deleteTargetIds: string[];
  evidence: (typeof growthActionEvidence.$inferInsert)[];
}): Promise<void> {
  const t = growthActionTargets;
  const e = growthActionEvidence;
  const deleteIds = sortBy(input.deleteTargetIds, (id) => id);
  const targets = sortBy(input.targets, (row) => row.actionId + row.targetKey);
  const evidence = sortBy(
    input.evidence,
    (row) => row.actionId + row.evidenceKey,
  );
  const build = [
    ...chunk(deleteIds, IDS_PER_STATEMENT).map(
      (ids) => (tx: Tx) => tx.delete(t).where(inArray(t.id, ids)),
    ),
    ...chunk(targets, TARGETS_PER_INSERT).map(
      (rows) => (tx: Tx) =>
        tx
          .insert(t)
          .values(rows)
          .onConflictDoUpdate({
            target: [t.actionId, t.targetKey],
            set: excluded(t, ["id", "actionId", "targetKey"]),
          }),
    ),
    ...chunk(evidence, EVIDENCE_PER_INSERT).map(
      (rows) => (tx: Tx) =>
        tx
          .insert(e)
          .values(rows)
          .onConflictDoUpdate({
            target: [e.actionId, e.evidenceKey],
            set: excluded(e, ["id", "actionId", "evidenceKey"]),
          }),
    ),
  ];
  for (const part of chunk(build, STATEMENTS_PER_BATCH)) {
    await runBatch((tx) => part.map((statement) => statement(tx)));
  }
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
};
