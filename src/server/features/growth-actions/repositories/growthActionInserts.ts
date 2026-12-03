import { eq, inArray, sql } from "drizzle-orm";
import { chunk, sortBy } from "remeda";
import { runBatch } from "@/db/runBatch";
import {
  growthActionEvents,
  growthActions,
  growthActionSources,
} from "@/db/schema";
import type {
  ActionActor,
  CandidateSource,
} from "@/server/features/growth-actions/types";
import type {
  ActionEventReason,
  GrowthActionStatus,
} from "@/types/schemas/growthActions";
import { atEvent, type Tx } from "./growthActionSourceWrites";

export type NewAction = {
  /** `lastEventId` is the id its creation event gets. */
  action: typeof growthActions.$inferInsert;
  sources: CandidateSource[];
};

type Creation = { actor: ActionActor; reason: ActionEventReason };

// D1 caps a statement at 100 bound parameters. An action binds up to 35.
const ACTIONS_PER_INSERT = 2;
// A source binds 14.
const SOURCES_PER_INSERT = 7;
const NEW_ACTIONS_PER_BATCH = 44;

/** A bound value in a SELECT list, which Postgres cannot type from a column. */
function textValue<T extends string | null>(value: T) {
  // Drizzle wants an alias; nothing refers to it, so every column shares one.
  return sql<T>`cast(${value} as text)`.as("value");
}

/** Writes nothing when the action did not get this event as its latest one. */
export function insertEvent(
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
export function insertSource(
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
          citedPageId: textValue(source.citedPageId),
          lastSeenAt: textValue(source.seenAt),
          topicId: textValue(source.topicId ?? null),
          brandStatementId: textValue(source.brandStatementId ?? null),
        })
        .from(growthActions)
        .where(atEvent(actionId, eventId)),
    )
    .onConflictDoNothing();
}

/** One creation event for each of the new actions that was inserted. */
function insertCreationEvents(
  tx: Tx,
  actionIds: string[],
  { actor, reason }: Creation,
) {
  // Keys must follow the table's column order.
  return tx.insert(growthActionEvents).select(
    tx
      .select({
        id: growthActions.lastEventId,
        actionId: growthActions.id,
        fromStatus: textValue(null),
        toStatus: growthActions.status,
        actorKind: textValue(actor.kind),
        actorUserId: textValue(actor.userId),
        actorLabel: textValue(actor.label),
        reason: textValue(reason),
        note: textValue(null),
        createdAt: growthActions.createdAt,
      })
      .from(growthActions)
      .where(inArray(growthActions.id, actionIds))
      .orderBy(growthActions.id),
  );
}

/**
 * Skips the sources of actions that were not inserted. D1 allows only five
 * SELECTs in a UNION, so the rows are a VALUES list; both dialects name its
 * columns `column1` and up.
 */
function insertNewSources(
  tx: Tx,
  rows: { actionId: string; source: CandidateSource }[],
) {
  const values = rows.map(({ actionId, source }, position) => {
    const row = [
      crypto.randomUUID(),
      actionId,
      source.kind,
      source.state,
      source.sourceKey,
      source.label,
      source.contentRecommendationId,
      source.schemaRecommendationId,
      source.auditId,
      source.issueType,
      source.citedPageId,
      source.seenAt,
      source.topicId ?? null,
      source.brandStatementId ?? null,
    ].map((value) => sql`cast(${value} as text)`);
    // The position is no parameter: seven rows already bind 98.
    return sql`(${sql.join([...row, sql.raw(String(position))], sql`, `)})`;
  });
  const column = <T = string>(n: number) =>
    sql<T>`v.${sql.raw(`column${n}`)}`.as("value");
  // Keys must follow the table's column order. SQLite cannot parse
  // SELECT … ON CONFLICT without the WHERE.
  return tx
    .insert(growthActionSources)
    .select(
      tx
        .select({
          id: column(1),
          projectId: growthActions.projectId,
          actionId: growthActions.id,
          kind: column<CandidateSource["kind"]>(3),
          state: column<CandidateSource["state"]>(4),
          sourceKey: column(5),
          label: column(6),
          contentRecommendationId: column<string | null>(7),
          schemaRecommendationId: column<string | null>(8),
          auditId: column<string | null>(9),
          issueType: column<string | null>(10),
          citedPageId: column<string | null>(11),
          lastSeenAt: column(12),
          topicId: column<string | null>(13),
          brandStatementId: column<string | null>(14),
        })
        .from(growthActions)
        .innerJoin(sql`(VALUES ${sql.join(values, sql`, `)}) AS v`, sql`true`)
        .where(eq(growthActions.id, sql`v.column2`))
        // Not by key: Postgres may collate it differently from the caller.
        .orderBy(sql`v.column15`),
    )
    .onConflictDoNothing();
}

/**
 * Inserts each action with its creation event and sources. An action whose
 * `dedupe_key` a concurrent sync took first writes nothing at all. Every write
 * is sorted, so two syncs take their Postgres locks in the same order.
 */
export async function insertActions(
  rows: NewAction[],
  created: Creation,
): Promise<void> {
  const sorted = sortBy(rows, (row) => row.action.dedupeKey);
  for (const batch of chunk(sorted, NEW_ACTIONS_PER_BATCH)) {
    const sources = sortBy(
      batch.flatMap(({ action, sources: own }) =>
        own.map((source) => ({ actionId: action.id, source })),
      ),
      (row) => row.source.sourceKey,
    );
    await runBatch((tx) => [
      ...chunk(batch, ACTIONS_PER_INSERT).map((part) =>
        tx
          .insert(growthActions)
          .values(part.map((row) => row.action))
          .onConflictDoNothing(),
      ),
      insertCreationEvents(
        tx,
        batch.map((row) => row.action.id),
        created,
      ),
      ...chunk(sources, SOURCES_PER_INSERT).map((part) =>
        insertNewSources(tx, part),
      ),
    ]);
  }
}
