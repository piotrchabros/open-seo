// Pure: the shapes of an action that the app and MCP read.
import type { growthActionEvidence } from "@/db/schema";
import {
  isSourceRemoved,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import { ACTION_LABELS } from "@/types/schemas/growthActions";

type StoredEvidence = typeof growthActionEvidence.$inferSelect;
type SourceNote =
  | typeof ACTION_LABELS.noLongerReported
  | typeof ACTION_LABELS.removed
  | null;

const isFinished = (action: StoredAction) =>
  action.status === "done" || action.status === "measured";

function sourceNoteFor(
  action: StoredAction,
  sources: StoredSource[],
): SourceNote {
  if (action.status !== "open" && action.status !== "in_progress") return null;
  if (sources.length === 0) return null;
  const live = sources.filter((source) => !isSourceRemoved(source));
  if (live.length === 0) return ACTION_LABELS.removed;
  const reporting = live.some(
    (source) => source.state === "open" || source.state === "closed",
  );
  const withdrawn = live.some((source) => source.state === "withdrawn");
  return !reporting && withdrawn ? ACTION_LABELS.noLongerReported : null;
}

/** The finding came back after the action was finished. */
export function isStillDetected(
  action: StoredAction,
  sources: StoredSource[],
): boolean {
  return (
    isFinished(action) &&
    sources.some((source) => source.state === "open") &&
    action.detectedAt !== null &&
    action.doneAt !== null &&
    action.detectedAt > action.doneAt &&
    action.problemResolvedAt === null
  );
}

/** Schema markup was deployed and its re-check has not run yet. */
function isAwaitingRecheck(
  action: StoredAction,
  sources: StoredSource[],
): boolean {
  return (
    isFinished(action) &&
    sources.some(
      (source) =>
        source.kind === "schema_recommendation" &&
        source.state === "closed" &&
        source.schemaRecommendationId !== null,
    )
  );
}

export function toRow(action: StoredAction, sources: StoredSource[]) {
  const stillDetected = isStillDetected(action, sources);
  const sourceNote = sourceNoteFor(action, sources);
  return {
    id: action.id,
    type: action.type,
    origin: action.origin,
    status: action.status,
    title: action.title,
    theme: action.theme,
    reason: action.reason,
    opportunity: action.opportunity,
    effort: action.effort,
    systemOpportunity: action.systemOpportunity,
    score: action.score,
    smallSample: action.smallSample,
    assigneeUserId: action.assigneeUserId,
    dueDate: action.dueDate,
    contentItemId: action.contentItemId,
    detectedAt: action.detectedAt,
    doneAt: action.doneAt,
    resolvedAutomatically: action.resolvedAutomatically,
    returnReason: action.returnReason,
    stillDetected,
    sourceNote,
    labels: [
      stillDetected ? ACTION_LABELS.stillDetected : null,
      action.resolvedAutomatically ? ACTION_LABELS.resolvedAutomatically : null,
      isAwaitingRecheck(action, sources) ? ACTION_LABELS.awaitingRecheck : null,
      sourceNote,
    ].filter((label) => label !== null),
    createdAt: action.createdAt,
    updatedAt: action.updatedAt,
  };
}

/** The ranking factors; null means no data, and a neutral value was used. */
export function toFactors(action: StoredAction) {
  return {
    demand: action.factorDemand,
    gap: action.factorGap,
    business: action.factorBusiness,
    confidence: action.factorConfidence,
  };
}

export function toEvidence(rows: StoredEvidence[], sources: StoredSource[]) {
  const removedSources = new Set(
    sources.filter(isSourceRemoved).map((source) => source.id),
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    label: row.label,
    valueText: row.valueText,
    provenance: row.provenance,
    fromDate: row.fromDate,
    observedAt: row.observedAt,
    sampleSize: row.sampleSize,
    engines: row.engines,
    href: row.href,
    removed:
      (row.kind === "answer" && row.observationId === null) ||
      (row.kind === "finding" &&
        (row.sourceId === null || removedSources.has(row.sourceId))),
  }));
}
