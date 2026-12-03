// Pure: what one sync changes on one stored action.
import { opportunityRose, scoreAction } from "@/shared/growth-scoring";
import {
  isSourceRemoved,
  type ActionCandidate,
  type ActionPlan,
  type CandidateSource,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import type {
  ActionEventReason,
  GrowthActionOrigin,
  GrowthActionStatus,
} from "@/types/schemas/growthActions";

type Patch = ActionPlan["patch"];
type Decision = {
  move?: { to: GrowthActionStatus; reason: ActionEventReason };
  patch?: Patch;
};

/**
 * `sources` are the action's own stored sources. The caller drops candidate
 * sources that another action already owns. Null means nothing differs.
 */
export function planAction(
  action: StoredAction,
  sources: StoredSource[],
  candidate: ActionCandidate | undefined,
  ctx: { origin: GrowthActionOrigin; now: string },
): ActionPlan | null {
  const merged = mergeSources(action, sources, candidate?.sources ?? []);
  const refreshed =
    candidate && (merged.hasOpen || merged.hasClosed)
      ? refreshFields(action, candidate, ctx.origin)
      : {};
  const { move, patch: decided } = decide(
    action,
    merged,
    candidate,
    refreshed.systemOpportunity ?? null,
    ctx.now,
  );

  // A completed action keeps its text and rating, unless this sync returns it.
  const completed = action.status === "done" || action.status === "measured";
  const patch: Patch = changedFields<StoredAction>(action, {
    ...(completed && !move ? {} : refreshed),
    detectedAt: merged.detectedAt,
    ...decided,
    ...(move ? { statusChangedAt: ctx.now } : {}),
  });
  const { sourceUpdates, newSources } = merged;
  const patched = Object.keys(patch).length > 0;
  if (!patched && !move && !sourceUpdates.length && !newSources.length) {
    return null;
  }
  return {
    action,
    patch: patched ? { ...patch, updatedAt: ctx.now } : patch,
    status: move ? { ...move, eventId: crypto.randomUUID() } : null,
    sourceUpdates,
    newSources,
  };
}

type MergedSources = ReturnType<typeof mergeSources>;

function mergeSources(
  action: StoredAction,
  stored: StoredSource[],
  verdicts: CandidateSource[],
) {
  // An open verdict counts as "detected again" only when it is newer than this.
  const threshold = latest(action.doneAt, action.problemResolvedAt);
  const isNews = (seenAt: string) => threshold === null || seenAt > threshold;

  const verdictByKey = new Map(verdicts.map((v) => [v.sourceKey, v]));
  const storedKeys = new Set(stored.map((s) => s.sourceKey));
  const newSources = verdicts.filter((v) => !storedKeys.has(v.sourceKey));

  const sourceUpdates: ActionPlan["sourceUpdates"] = [];
  const live: Pick<StoredSource, "sourceKey" | "state" | "lastSeenAt">[] =
    newSources.map((v) => ({
      sourceKey: v.sourceKey,
      state: v.state,
      lastSeenAt: v.seenAt,
    }));
  // A source was newly closed, or an open one stopped being open.
  let closureEdge = newSources.some((v) => v.state === "closed");
  let withdrawnEdge = false;
  // A source was newly resolved, or an unresolved one was newly found removed.
  let resolutionEdge = newSources.some((v) => v.state === "resolved");

  for (const source of stored) {
    const verdict = verdictByKey.get(source.sourceKey);
    // Stale findings of a slow sync must not reopen a closed source.
    const ignored =
      verdict?.state === "open" &&
      source.state !== "open" &&
      !isNews(verdict.seenAt);
    const set = ignored ? {} : sourceChanges(source, verdict);
    if (Object.keys(set).length > 0) sourceUpdates.push({ id: source.id, set });

    const next = { ...source, ...set };
    if (next.state !== source.state) {
      if (next.state === "closed" || source.state === "open")
        closureEdge = true;
      if (next.state === "withdrawn") withdrawnEdge = true;
    }
    const removed = isSourceRemoved(next);
    if (!removed) live.push(next);
    if (
      next.state !== source.state &&
      next.state === (removed ? "withdrawn" : "resolved")
    ) {
      resolutionEdge = true;
    }
  }

  const open = live.filter((s) => s.state === "open");
  const closed = live.filter((s) => s.state === "closed");
  const closedAs = closed.map((s) => verdictByKey.get(s.sourceKey)?.closedAs);
  return {
    sourceUpdates,
    newSources,
    total: stored.length + newSources.length,
    closureEdge,
    withdrawnEdge,
    resolutionEdge,
    hasOpen: open.some((s) => isNews(s.lastSeenAt)),
    hasClosed: closed.length > 0,
    allResolved: live.length > 0 && live.every((s) => s.state === "resolved"),
    // Not stored, so null when no closed source has a verdict in this sync.
    closedAs: closedAs.includes("done")
      ? ("done" as const)
      : closedAs.includes("dismissed")
        ? ("dismissed" as const)
        : null,
    detectedAt: latest(action.detectedAt, ...open.map((s) => s.lastSeenAt)),
  };
}

function sourceChanges(
  source: StoredSource,
  verdict: CandidateSource | undefined,
): Partial<StoredSource> {
  if (verdict) {
    return changedFields(source, {
      state: verdict.state,
      label: verdict.label,
      contentRecommendationId: verdict.contentRecommendationId,
      schemaRecommendationId: verdict.schemaRecommendationId,
      auditId: verdict.auditId,
      issueType: verdict.issueType,
      lastSeenAt:
        verdict.seenAt > source.lastSeenAt ? verdict.seenAt : source.lastSeenAt,
    });
  }
  // Makes a deleted finding a visible change. `resolved` stays resolved.
  const wasReported = source.state === "open" || source.state === "closed";
  return wasReported && isSourceRemoved(source) ? { state: "withdrawn" } : {};
}

function refreshFields(
  action: StoredAction,
  candidate: ActionCandidate,
  origin: GrowthActionOrigin,
): Patch {
  const { effort, factors, smallSample } = candidate;
  const { score, opportunity, confidence } = scoreAction({
    ...factors,
    smallSample,
    effort,
  });
  const sameOrigin = action.origin === origin;
  return {
    systemOpportunity: opportunity,
    score,
    factorDemand: factors.demand,
    factorGap: factors.gap,
    factorBusiness: factors.business,
    factorConfidence: confidence,
    smallSample,
    ...(sameOrigin && action.ratingEditedAt === null
      ? { opportunity, effort }
      : {}),
    ...(sameOrigin && action.textEditedAt === null
      ? {
          title: candidate.title,
          theme: candidate.theme,
          reason: candidate.reason,
          steps: candidate.steps,
        }
      : {}),
  };
}

/** The transition table; the first matching row wins. */
function decide(
  action: StoredAction,
  merged: MergedSources,
  candidate: ActionCandidate | undefined,
  systemLevel: StoredAction["systemOpportunity"],
  now: string,
): Decision {
  if (merged.total === 0) return {};
  const { hasOpen, hasClosed, allResolved } = merged;
  const claim: Patch =
    candidate?.contentItemId && action.contentItemId === null
      ? { contentItemId: candidate.contentItemId }
      : {};
  const markResolved: Decision =
    allResolved && action.problemResolvedAt === null
      ? { patch: { problemResolvedAt: now } }
      : {};

  switch (action.status) {
    case "proposed":
      if (hasOpen) return { patch: claim };
      if (!allResolved && hasClosed) {
        return followClosure(merged, systemLevel, now) ?? {};
      }
      return {
        move: { to: "no_longer_applies", reason: "no_longer_applies" },
        ...markResolved,
      };

    case "no_longer_applies":
      if (!hasOpen) return markResolved;
      // Back after a mere withdrawal is not a "reappeared" problem to the user.
      return systemReturn(
        "proposed",
        "reappeared",
        action.problemResolvedAt ? "reappeared" : null,
        claim,
      );

    case "open":
    case "in_progress": {
      // Needs a change in this sync: old resolved sources alone must not undo
      // a reopen.
      if (allResolved && merged.resolutionEdge) {
        return {
          move: { to: "done", reason: "resolved_automatically" },
          patch: {
            resolvedAutomatically: true,
            doneAt: now,
            problemResolvedAt: now,
          },
        };
      }
      const closure = hasOpen ? null : followClosure(merged, systemLevel, now);
      if (closure) return closure;
      // An unpublished item exists, so the work has started.
      if (
        action.status === "open" &&
        candidate?.contentItemId &&
        (claim.contentItemId || merged.withdrawnEdge)
      ) {
        return { move: { to: "in_progress", reason: "started" }, patch: claim };
      }
      return { patch: claim };
    }

    case "dismissed":
      if (hasOpen && action.problemResolvedAt) {
        return systemReturn("proposed", "reappeared", "reappeared", claim);
      }
      // `systemLevel` is null unless a live source is open or closed.
      if (
        systemLevel &&
        action.dismissedOpportunity &&
        opportunityRose(action.dismissedOpportunity, systemLevel)
      ) {
        return systemReturn(
          "proposed",
          "opportunity_rose",
          "opportunity_rose",
          claim,
        );
      }
      return markResolved;

    case "done":
    case "measured":
      if (hasOpen && action.problemResolvedAt) {
        return systemReturn("open", "reappeared", "reappeared", claim);
      }
      return markResolved;

    default:
      return action.status satisfies never;
  }
}

/**
 * Follows a person's closure at the source, only on a closing change in this
 * sync: a returned action must not be closed again by its still-closed source.
 */
function followClosure(
  merged: MergedSources,
  systemLevel: StoredAction["systemOpportunity"],
  now: string,
): Decision | null {
  if (!merged.closureEdge || merged.closedAs === null) return null;
  return {
    move: { to: merged.closedAs, reason: "source_closed" },
    patch:
      merged.closedAs === "done"
        ? { doneAt: now }
        : { dismissedOpportunity: systemLevel },
  };
}

function systemReturn(
  to: "proposed" | "open",
  reason: "reappeared" | "opportunity_rose",
  returnReason: StoredAction["returnReason"],
  claim: Patch,
): Decision {
  return {
    move: { to, reason },
    patch: {
      ...claim,
      returnReason,
      problemResolvedAt: null,
      doneAt: null,
      dismissedOpportunity: null,
      resolvedAutomatically: false,
    },
  };
}

/** The newest ISO timestamp, ignoring nulls. */
function latest(...times: (string | null)[]): string | null {
  return times.reduce(
    (max, t) => (t !== null && (max === null || t > max) ? t : max),
    null,
  );
}

function changedFields<T extends object>(row: T, next: Partial<T>): Partial<T> {
  const changed: Partial<T> = {};
  for (const key in next) {
    if (differs(row[key], next[key])) changed[key] = next[key];
  }
  return changed;
}

// Postgres stores factors as 4-byte floats, so they come back rounded.
function differs(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) > 1e-6;
  }
  return a !== b;
}
