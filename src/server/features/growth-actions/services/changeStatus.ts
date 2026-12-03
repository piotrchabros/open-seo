import { groupBy } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import {
  recommendationIds,
  type ActionActor,
  type ActionPlan,
  type SourceWrite,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import type {
  ActionEventReason,
  UserActionStatus,
} from "@/types/schemas/growthActions";
import { captureImpactQuietly } from "./impactCapture";

type Skipped = { actionId: string; reason: string };

/**
 * Moves each action to `to` as the user's own choice. An illegal move is
 * listed in `skipped`, never thrown. A move that lost to a concurrent change
 * is planned once more from what is stored now.
 */
export async function changeStatus(input: {
  projectId: string;
  actionIds: string[];
  to: UserActionStatus;
  actor: ActionActor;
  reason?: ActionEventReason;
  note?: string;
  /** Extra fields written in the same guarded update; never from a schema. */
  patch?: ActionPlan["patch"];
}): Promise<{ changed: number; skipped: Skipped[] }> {
  const { projectId } = input;
  const now = new Date().toISOString();
  const ids = [...new Set(input.actionIds)];
  const skipped: Skipped[] = [];

  const plan = (action: StoredAction, sources: StoredSource[]) => {
    const result = planChange(action, sources, input, now);
    if (typeof result === "string") {
      skipped.push({ actionId: action.id, reason: result });
      return [];
    }
    return [result];
  };

  const [actions, sources] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
  ]);
  const actionById = new Map(actions.map((a) => [a.id, a]));
  const sourcesByAction = groupBy(sources, (s) => s.actionId);
  const plans = ids.flatMap((id) => {
    const action = actionById.get(id);
    if (!action) {
      skipped.push({ actionId: id, reason: "Action not found." });
      return [];
    }
    return plan(action, sourcesByAction[id] ?? []);
  });
  const lostIds = await GrowthActionRepository.applyPlans(
    projectId,
    plans,
    now,
  );

  const retries: ActionPlan[] = [];
  for (const id of lostIds) {
    const [[action], own] = await Promise.all([
      GrowthActionRepository.listActions(projectId, id),
      GrowthActionRepository.listSources(projectId, id),
    ]);
    if (action) retries.push(...plan(action, own));
    else skipped.push({ actionId: id, reason: "Action not found." });
  }
  const lostAgain = await GrowthActionRepository.applyPlans(
    projectId,
    retries,
    now,
  );
  for (const actionId of lostAgain) {
    skipped.push({ actionId, reason: "Changed by someone else. Try again." });
  }

  const changed = ids.length - skipped.length;
  if (input.to === "done" && changed > 0) await captureImpactQuietly(projectId);
  return { changed, skipped };
}

/** The plan for one legal move, else the reason it is not allowed. */
function planChange(
  action: StoredAction,
  sources: StoredSource[],
  input: {
    to: UserActionStatus;
    actor: ActionActor;
    reason?: ActionEventReason;
    note?: string;
    patch?: ActionPlan["patch"];
  },
  now: string,
): ActionPlan | string {
  const { to } = input;
  const from = action.status;
  const stamp = { statusChangedAt: now, updatedAt: now };
  let reason: ActionEventReason;
  let patch: ActionPlan["patch"] = {};
  let sourceTo: SourceWrite["to"] | null = null;

  if (from === to) return `Already ${to}.`;
  if (
    to === "dismissed" &&
    ["proposed", "open", "in_progress"].includes(from)
  ) {
    reason = "dismissed";
    patch = { dismissedOpportunity: action.systemOpportunity };
    sourceTo = "dismissed";
  } else if (to === "done" && (from === "open" || from === "in_progress")) {
    reason = "completed";
    patch = { doneAt: now, resolvedAutomatically: false };
    sourceTo = "done";
  } else if (to === "open" && from === "proposed") {
    reason = "kept";
  } else if (to === "open" && from === "in_progress") {
    reason = "reopened";
  } else if (
    to === "open" &&
    ["done", "measured", "dismissed"].includes(from)
  ) {
    reason = "reopened";
    patch = {
      doneAt: null,
      problemResolvedAt: null,
      dismissedOpportunity: null,
      returnReason: null,
      resolvedAutomatically: false,
    };
    sourceTo = "open";
  } else if (to === "in_progress" && from === "open") {
    reason = "started";
  } else {
    return `An action that is ${from} cannot be set to ${to}.`;
  }

  return {
    action,
    patch: { ...patch, ...input.patch, ...stamp },
    status: {
      to,
      reason: input.reason ?? reason,
      eventId: crypto.randomUUID(),
      actor: input.actor,
      note: input.note ?? null,
    },
    sourceUpdates: [],
    newSources: [],
    sourceWrite: sourceTo
      ? { to: sourceTo, ...recommendationIds(sources), includeResolved: true }
      : null,
  };
}
