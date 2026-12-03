// Pure: what one sync changes on one stored action.
import { opportunityRose, scoreAction } from "@/shared/growth-scoring";
import {
  isReported,
  isSourceRemoved,
  recommendationIds,
  SYSTEM_ACTOR,
  type ActionActor,
  type ActionCandidate,
  type ActionPlan,
  type CandidateSource,
  type SourceWrite,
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
type PlanContext = {
  origin: GrowthActionOrigin;
  now: string;
  actor: ActionActor;
  /** When each live content item was published, by item id. */
  publishedAt?: Map<string, string>;
};

/**
 * `sources` are the action's own stored sources. The caller drops candidate
 * sources that another action already owns. Null means nothing differs.
 */
export function planAction(
  action: StoredAction,
  sources: StoredSource[],
  candidate: ActionCandidate | undefined,
  ctx: PlanContext,
): ActionPlan | null {
  const merged = mergeSources(action, sources, candidate?.sources ?? []);
  // Only a candidate that reports the problem knows its rating and text.
  const refreshed =
    candidate && isReported(candidate) && (merged.hasOpen || merged.hasClosed)
      ? refreshFields(action, candidate, ctx.origin)
      : {};
  const { move, patch: decided } = decide(
    action,
    merged,
    candidate,
    refreshed.systemOpportunity ?? null,
    ctx,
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
  const sourceWrite = planSourceWrite(action, merged, move);
  const patched = Object.keys(patch).length > 0;
  if (
    !patched &&
    !move &&
    !sourceUpdates.length &&
    !newSources.length &&
    !sourceWrite
  ) {
    return null;
  }
  return {
    action,
    patch: patched ? { ...patch, updatedAt: ctx.now } : patch,
    status: move
      ? {
          ...move,
          eventId: crypto.randomUUID(),
          // Only closing a finding is a person's doing.
          actor: move.reason === "source_closed" ? ctx.actor : SYSTEM_ACTOR,
          note: null,
        }
      : null,
    sourceUpdates,
    newSources,
    sourceWrite,
  };
}

/** What a sync writes back, so that no source contradicts its action. */
function planSourceWrite(
  action: StoredAction,
  merged: MergedSources,
  move: Decision["move"],
): SourceWrite | null {
  const { status } = action;
  if (status !== "dismissed" && status !== "done" && status !== "measured") {
    return null;
  }
  // A finished or dismissed action only moves when the system returns it.
  if (move) {
    return { to: "open", ...merged.recommendations, includeResolved: false };
  }
  // A refresh reopened what the action had closed, and nothing returned it.
  if (action.problemResolvedAt || !merged.reopenedContentIds.length) {
    return null;
  }
  return {
    to: status === "dismissed" ? "dismissed" : "done",
    contentIds: merged.reopenedContentIds,
    schemaIds: [],
    includeResolved: false,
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
  const live: Pick<
    StoredSource,
    | "sourceKey"
    | "kind"
    | "state"
    | "lastSeenAt"
    | "contentRecommendationId"
    | "schemaRecommendationId"
  >[] = newSources.map((v) => ({ ...v, lastSeenAt: v.seenAt }));
  // Content recommendations that a refresh reopened. A new finding is not one:
  // it stays open and visible in Content.
  const reopenedContentIds: string[] = [];
  // A source was newly closed, or an open one stopped being open. What was
  // closed before the action existed says nothing about it.
  let newlyClosed = newSources.some(
    (v) => v.state === "closed" && v.seenAt > action.createdAt,
  );
  let openEnded = false;
  let withdrawnEdge = false;
  // The kinds of the sources that were newly resolved.
  const resolvedKinds = newSources.flatMap((v) =>
    v.state === "resolved" ? v.kind : [],
  );
  // A deleted finding proves nothing, so it never counts as resolved.
  let removedUnresolved = false;

  for (const source of stored) {
    const verdict = verdictByKey.get(source.sourceKey);
    // Stale findings of a slow sync must neither reopen a closed source nor
    // close one that was reopened after they were read.
    const ignored =
      verdict !== undefined &&
      verdict.state !== source.state &&
      ((verdict.state === "open" && !isNews(verdict.seenAt)) ||
        (verdict.state === "closed" && verdict.seenAt < source.lastSeenAt));
    const set = ignored ? {} : sourceChanges(source, verdict);
    if (Object.keys(set).length > 0) sourceUpdates.push({ id: source.id, set });

    // As reported, so also where a stale verdict left the source closed.
    if (
      verdict?.state === "open" &&
      verdict.contentRecommendationId &&
      (source.state === "closed" || source.state === "withdrawn")
    ) {
      reopenedContentIds.push(verdict.contentRecommendationId);
    }

    const next = { ...source, ...set };
    if (next.state !== source.state) {
      if (next.state === "closed") newlyClosed = true;
      else if (source.state === "open") openEnded = true;
      if (next.state === "withdrawn") withdrawnEdge = true;
      if (next.state === "resolved") resolvedKinds.push(next.kind);
    }
    const removed = isSourceRemoved(next);
    if (!removed) live.push(next);
    else if (next.state !== "resolved") removedUnresolved = true;
  }

  // The import outranks an analysis signal, which lags weeks behind a fix. Not
  // for Optimize: its key collects different problems of one page.
  const unresolved = live.filter((s) => s.state !== "resolved");
  const importDecides =
    action.type !== "optimize" &&
    resolvedKinds.some((kind) => kind !== "analysis_signal") &&
    !removedUnresolved &&
    unresolved.every((s) => s.kind === "analysis_signal");

  const open = live.filter((s) => s.state === "open");
  const closed = live.filter((s) => s.state === "closed");
  // So does a person's closure at the source: an open signal must not veto it.
  const importOnly = importDecides || (newlyClosed && !removedUnresolved);
  const heard = open.filter((s) => !importOnly || s.kind !== "analysis_signal");
  const closedAs = closed.map((s) => verdictByKey.get(s.sourceKey)?.closedAs);
  return {
    sourceUpdates,
    newSources,
    total: stored.length + newSources.length,
    closureEdge: newlyClosed || openEnded,
    withdrawnEdge,
    resolutionEdge: resolvedKinds.length > 0,
    hasOpen: heard.some((s) => isNews(s.lastSeenAt)),
    hasClosed: closed.length > 0,
    allResolved:
      importDecides ||
      (live.length > 0 && !removedUnresolved && unresolved.length === 0),
    // Not stored, so null when no closed source has a verdict in this sync.
    closedAs: closedAs.includes("done")
      ? ("done" as const)
      : closedAs.includes("dismissed")
        ? ("dismissed" as const)
        : null,
    detectedAt: latest(action.detectedAt, ...open.map((s) => s.lastSeenAt)),
    recommendations: recommendationIds(live),
    reopenedContentIds,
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
      citedPageId: verdict.citedPageId,
      topicId: verdict.topicId ?? null,
      brandStatementId: verdict.brandStatementId ?? null,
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
  ctx: PlanContext,
): Decision {
  const { now } = ctx;
  const { hasOpen, hasClosed, allResolved } = merged;
  if (isPublishedSince(action, ctx.publishedAt)) {
    // A signal that still reports the problem must not reopen the action, and
    // without a source a first signal is not a return.
    return completeAutomatically(now, allResolved ? now : null);
  }
  if (merged.total === 0) return {};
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
        return completeAutomatically(now, now);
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
 * For content, solved means published, whatever the sources say. A status
 * change after the publication stands.
 */
function isPublishedSince(
  action: StoredAction,
  publishedAt: PlanContext["publishedAt"],
): boolean {
  if (action.type !== "content" || !action.contentItemId) return false;
  if (action.status !== "open" && action.status !== "in_progress") return false;
  const liveAt = publishedAt?.get(action.contentItemId) ?? "";
  return liveAt > (action.statusChangedAt ?? action.createdAt);
}

const completeAutomatically = (
  doneAt: string,
  problemResolvedAt: string | null,
): Decision => ({
  move: { to: "done", reason: "resolved_automatically" },
  patch: { resolvedAutomatically: true, doneAt, problemResolvedAt },
});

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
