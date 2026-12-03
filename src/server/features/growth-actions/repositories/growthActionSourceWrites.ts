// Carries an action's status over to the recommendations it came from.
import {
  and,
  eq,
  exists,
  inArray,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { sortBy } from "remeda";
import type { runBatch } from "@/db/runBatch";
import {
  contentRecommendations,
  growthActions,
  growthActionSources,
  schemaRecommendations,
} from "@/db/schema";
import type { SourceWrite } from "@/server/features/growth-actions/types";
import {
  SCHEMA_OPEN_STAGES,
  type SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";

export type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

type SourceWriteInput = {
  projectId: string;
  actionId: string;
  /** Nothing is written once the action has moved past this event. */
  eventId: string;
  write: SourceWrite;
  now: string;
};

/** Matches the action only while `eventId` is its latest status event. */
export function atEvent(actionId: string, eventId: string) {
  return and(
    eq(growthActions.id, actionId),
    eq(growthActions.lastEventId, eventId),
  );
}

/**
 * Two statements per recommendation: the row itself, then its source, which
 * changes only when the row now is what this batch made it.
 */
export function sourceWriteStatements(
  tx: Tx,
  input: SourceWriteInput,
): Promise<unknown>[] {
  const { to, contentIds, schemaIds } = input.write;
  return [
    ...sortBy(contentIds, (id) => id).flatMap((id) =>
      contentStatements(tx, input, id),
    ),
    // A reopen keeps the order: the first row of a key blocks the others.
    ...(to === "open" ? schemaIds : sortBy(schemaIds, (id) => id)).flatMap(
      (id) => schemaStatements(tx, input, id),
    ),
  ];
}

function contentStatements(
  tx: Tx,
  input: SourceWriteInput,
  id: string,
): Promise<unknown>[] {
  const { to } = input.write;
  const r = contentRecommendations;
  const closedByUser = to !== "open";
  const row = and(eq(r.id, id), eq(r.projectId, input.projectId));
  return [
    tx
      .update(r)
      .set({ status: to, closedByUser, updatedAt: input.now })
      .where(
        and(
          row,
          // A row that a refresh closed stays closed: the next refresh would
          // close it again and so undo the reopen.
          to === "open"
            ? or(eq(r.status, "dismissed"), eq(r.closedByUser, true))
            : eq(r.status, "open"),
          isCurrent(tx, input),
        ),
      ),
    updateSource(
      tx,
      input,
      eq(growthActionSources.contentRecommendationId, id),
      exists(
        tx
          .select({ id: r.id })
          .from(r)
          .where(
            and(
              row,
              eq(r.status, to),
              eq(r.closedByUser, closedByUser),
              eq(r.updatedAt, input.now),
            ),
          ),
      ),
    ),
  ];
}

function schemaStatements(
  tx: Tx,
  input: SourceWriteInput,
  id: string,
): Promise<unknown>[] {
  const { now } = input;
  const r = schemaRecommendations;
  const row = and(eq(r.id, id), eq(r.projectId, input.projectId));
  const { from, to, set } = schemaTransition(input.write, now);
  return [
    tx
      .update(r)
      .set({ ...set, updatedAt: now })
      .where(
        and(
          row,
          inArray(r.stage, from),
          input.write.to === "open" ? keyIsFree(tx) : undefined,
          isCurrent(tx, input),
        ),
      ),
    updateSource(
      tx,
      input,
      eq(growthActionSources.schemaRecommendationId, id),
      exists(
        tx
          .select({ id: r.id })
          .from(r)
          .where(and(row, inArray(r.stage, to), eq(r.updatedAt, now))),
      ),
    ),
  ];
}

function schemaTransition(
  write: SourceWrite,
  now: string,
): {
  from: SchemaRecommendationStage[];
  to: SchemaRecommendationStage[];
  set: {
    stage: SchemaRecommendationStage | SQL;
    deployedAt?: string | null;
    resolvedAt?: null;
  };
} {
  switch (write.to) {
    case "dismissed":
      return {
        from: [...SCHEMA_OPEN_STAGES],
        to: ["dismissed"],
        set: { stage: "dismissed" },
      };
    case "done":
      // Awaits a check that a person starts.
      return {
        from: ["generate", "deploy"],
        to: ["recheck"],
        set: { stage: "recheck", deployedAt: now },
      };
    case "open":
      return {
        from: [
          "dismissed",
          "recheck",
          ...(write.includeResolved ? (["resolved"] as const) : []),
        ],
        to: ["generate", "deploy"],
        set: {
          stage: sql`CASE WHEN ${schemaRecommendations.generatedMarkup} IS NULL THEN 'generate' ELSE 'deploy' END`,
          deployedAt: null,
          resolvedAt: null,
        },
      };
    default:
      return write.to satisfies never;
  }
}

/** No other open row has the key of `schema_recommendations_open_idx`. */
function keyIsFree(tx: Tx) {
  const r = schemaRecommendations;
  const other = alias(r, "other");
  return notExists(
    tx
      .select({ id: other.id })
      .from(other)
      .where(
        and(
          ne(other.id, r.id),
          eq(other.projectId, r.projectId),
          eq(other.domain, r.domain),
          eq(other.schemaType, r.schemaType),
          sql`coalesce(${other.pageUrl}, '') = coalesce(${r.pageUrl}, '')`,
          inArray(other.stage, [...SCHEMA_OPEN_STAGES]),
        ),
      ),
  );
}

function isCurrent(tx: Tx, input: SourceWriteInput) {
  return exists(
    tx
      .select({ id: growthActions.id })
      .from(growthActions)
      .where(atEvent(input.actionId, input.eventId)),
  );
}

function updateSource(
  tx: Tx,
  input: SourceWriteInput,
  isSource: SQL,
  wasWritten: SQL,
) {
  return tx
    .update(growthActionSources)
    .set({
      state: input.write.to === "open" ? "open" : "closed",
      lastSeenAt: input.now,
    })
    .where(
      and(
        eq(growthActionSources.actionId, input.actionId),
        isSource,
        isCurrent(tx, input),
        wasWritten,
      ),
    );
}
