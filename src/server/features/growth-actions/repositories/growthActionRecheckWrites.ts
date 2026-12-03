import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import { growthActions } from "@/db/schema";
import type {
  RECHECK_OUTCOMES,
  GrowthActionStatus,
} from "@/types/schemas/growthActions";
import { inProject } from "./growthActionReads";

export const RECHECKABLE_STATUSES: GrowthActionStatus[] = [
  "open",
  "in_progress",
  "done",
  "measured",
];

const ofRecheck = (projectId: string, actionId: string, recheckId: string) =>
  and(inProject(projectId, actionId), eq(growthActions.recheckId, recheckId));

/** Claims the action's one re-check slot; false when one is live or the status does not allow it. */
async function claimRecheck(
  projectId: string,
  actionId: string,
  recheckId: string,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(growthActions)
    .set({
      recheckId,
      recheckStatus: "queued",
      recheckStartedAt: now,
      recheckOutcome: null,
      recheckMessage: null,
    })
    .where(
      and(
        inProject(projectId, actionId),
        isNull(growthActions.recheckStatus),
        inArray(growthActions.status, RECHECKABLE_STATUSES),
      ),
    )
    .returning({ id: growthActions.id });
  return rows.length > 0;
}

/** Repeatable, so a retried step still finds its own re-check. */
async function markRecheckRunning(
  projectId: string,
  actionId: string,
  recheckId: string,
): Promise<boolean> {
  const rows = await db
    .update(growthActions)
    .set({ recheckStatus: "running" })
    .where(
      and(
        ofRecheck(projectId, actionId, recheckId),
        isNotNull(growthActions.recheckStatus),
      ),
    )
    .returning({ id: growthActions.id });
  return rows.length > 0;
}

/** Points a live re-check at the job that replaced it. */
async function replaceRecheckId(
  projectId: string,
  actionId: string,
  from: string,
  to: string,
): Promise<boolean> {
  const rows = await db
    .update(growthActions)
    .set({ recheckId: to })
    .where(
      and(
        ofRecheck(projectId, actionId, from),
        isNotNull(growthActions.recheckStatus),
      ),
    )
    .returning({ id: growthActions.id });
  return rows.length > 0;
}

/** Clears a claim whose job never started. */
async function releaseRecheck(
  projectId: string,
  actionId: string,
  recheckId: string,
): Promise<void> {
  await db
    .update(growthActions)
    .set({
      recheckId: null,
      recheckStatus: null,
      recheckStartedAt: null,
    })
    .where(
      and(
        ofRecheck(projectId, actionId, recheckId),
        isNotNull(growthActions.recheckStatus),
      ),
    );
}

/**
 * Settles a live re-check; false when it was already settled or replaced.
 * `resolvedAtEvent` also stamps `problemResolvedAt`, and then writes nothing
 * unless the action is still at that event.
 */
async function saveRecheckResult(input: {
  projectId: string;
  actionId: string;
  recheckId: string;
  outcome: (typeof RECHECK_OUTCOMES)[number];
  message: string | null;
  now: string;
  resolvedAtEvent?: string;
}): Promise<boolean> {
  const { projectId, actionId, recheckId, now, resolvedAtEvent } = input;
  const rows = await db
    .update(growthActions)
    .set({
      recheckStatus: null,
      recheckOutcome: input.outcome,
      recheckMessage: input.message,
      recheckedAt: now,
      ...(resolvedAtEvent && { problemResolvedAt: now, updatedAt: now }),
    })
    .where(
      and(
        ofRecheck(projectId, actionId, recheckId),
        isNotNull(growthActions.recheckStatus),
        resolvedAtEvent
          ? eq(growthActions.lastEventId, resolvedAtEvent)
          : undefined,
      ),
    )
    .returning({ id: growthActions.id });
  return rows.length > 0;
}

/** Stores the item while the action has none and is still live; returns the id the action ends up with. */
async function claimContentItem(
  projectId: string,
  actionId: string,
  itemId: string,
): Promise<string | null> {
  const rows = await db
    .update(growthActions)
    .set({ contentItemId: itemId })
    .where(
      and(
        inProject(projectId, actionId),
        isNull(growthActions.contentItemId),
        inArray(growthActions.status, ["open", "in_progress"]),
      ),
    )
    .returning({ id: growthActions.id });
  if (rows.length > 0) return itemId;
  const [row] = await db
    .select({ contentItemId: growthActions.contentItemId })
    .from(growthActions)
    .where(inProject(projectId, actionId));
  return row?.contentItemId ?? null;
}

export const recheckWrites = {
  claimRecheck,
  markRecheckRunning,
  replaceRecheckId,
  releaseRecheck,
  saveRecheckResult,
  claimContentItem,
};
