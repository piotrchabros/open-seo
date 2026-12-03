import { groupBy, mapToObj, sortBy } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { ImpactRepository } from "@/server/features/growth-actions/repositories/ImpactRepository";
import { GrowthSettingsRepository } from "@/server/features/growth-actions/repositories/GrowthSettingsRepository";
import {
  isSourceRemoved,
  SYSTEM_ACTOR,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import { AppError } from "@/server/lib/errors";
import {
  EFFORT_LEVELS,
  GROWTH_ACTION_STATUSES,
  OPPORTUNITY_LEVELS,
  type growthActionListSchema,
  type GrowthActionStatus,
} from "@/types/schemas/growthActions";
import type { z } from "zod";
import { nextStepFor } from "./actionSteps";
import { changeStatus } from "./changeStatus";
import { createAction, updateAction } from "./editActions";
import { syncActions } from "./syncActions";

const REVIEW_STATUSES: GrowthActionStatus[] = ["proposed"];
const TASK_STATUSES: GrowthActionStatus[] = [
  "open",
  "in_progress",
  "done",
  "measured",
];

type SourceNote = "No longer reported" | "Removed" | null;

// Ranks put high opportunity and small effort first.
const opportunityRank = (action: StoredAction) =>
  OPPORTUNITY_LEVELS.indexOf(action.opportunity);
const effortRank = (action: StoredAction) =>
  EFFORT_LEVELS.indexOf(action.effort);
// A null score sorts last.
const scoreKey = (action: StoredAction) => action.score ?? -Infinity;

function sortTasks(actions: StoredAction[]): StoredAction[] {
  return sortBy(
    actions,
    [scoreKey, "desc"],
    opportunityRank,
    effortRank,
    (action) => action.dedupeKey,
  );
}

/** Themes ordered by their best action, then name; actions ranked within each. */
function sortReview(actions: StoredAction[]): StoredAction[] {
  const themes = Object.entries(groupBy(actions, (action) => action.theme)).map(
    ([theme, rows]) => ({
      theme,
      rows: sortBy(
        rows,
        opportunityRank,
        [scoreKey, "desc"],
        effortRank,
        (action) => action.dedupeKey,
      ),
    }),
  );
  return sortBy(
    themes,
    (group) => opportunityRank(group.rows[0]),
    [(group) => scoreKey(group.rows[0]), "desc"],
    (group) => effortRank(group.rows[0]),
    (group) => group.theme,
  ).flatMap((group) => group.rows);
}

function sourceNoteFor(
  action: StoredAction,
  sources: StoredSource[],
): SourceNote {
  if (action.status !== "open" && action.status !== "in_progress") return null;
  if (sources.length === 0) return null;
  const live = sources.filter((source) => !isSourceRemoved(source));
  if (live.length === 0) return "Removed";
  const reporting = live.some(
    (source) => source.state === "open" || source.state === "closed",
  );
  const withdrawn = live.some((source) => source.state === "withdrawn");
  return !reporting && withdrawn ? "No longer reported" : null;
}

/** The finding came back after the action was finished. */
function isStillDetected(
  action: StoredAction,
  sources: StoredSource[],
): boolean {
  return (
    (action.status === "done" || action.status === "measured") &&
    sources.some((source) => source.state === "open") &&
    action.detectedAt !== null &&
    action.doneAt !== null &&
    action.detectedAt > action.doneAt &&
    action.problemResolvedAt === null
  );
}

function toRow(action: StoredAction, sources: StoredSource[]) {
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
    stillDetected: isStillDetected(action, sources),
    sourceNote: sourceNoteFor(action, sources),
    createdAt: action.createdAt,
    updatedAt: action.updatedAt,
  };
}

async function listActions(input: z.infer<typeof growthActionListSchema>) {
  const { projectId } = input;
  await syncActions(projectId, SYSTEM_ACTOR);
  const [all, sources, syncedAt] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
    GrowthSettingsRepository.getSyncedAt(projectId),
  ]);

  const counts = mapToObj(GROWTH_ACTION_STATUSES, (status) => [
    status,
    all.filter((action) => action.status === status).length,
  ]);

  const viewStatuses =
    input.view === "review"
      ? REVIEW_STATUSES
      : input.view === "tasks"
        ? TASK_STATUSES
        : undefined;
  const statuses = input.status ? [input.status] : viewStatuses;
  const needle = input.q?.toLowerCase();
  const matching = all.filter(
    (action) =>
      (!statuses || statuses.includes(action.status)) &&
      (!input.type || action.type === input.type) &&
      (!input.theme || action.theme === input.theme) &&
      (!needle ||
        [action.title, action.theme, action.reason].some((text) =>
          text.toLowerCase().includes(needle),
        )),
  );

  const sourcesByAction = groupBy(sources, (source) => source.actionId);
  const ordered =
    input.view === "review" ? sortReview(matching) : sortTasks(matching);
  return {
    actions: ordered.map((action) =>
      toRow(action, sourcesByAction[action.id] ?? []),
    ),
    counts,
    syncedAt,
  };
}

async function getAction(input: { projectId: string; actionId: string }) {
  const { projectId, actionId } = input;
  await syncActions(projectId, SYSTEM_ACTOR);
  const detail = await GrowthActionRepository.getActionDetail(
    projectId,
    actionId,
  );
  if (!detail) throw new AppError("NOT_FOUND", "Action not found.");
  const { action, sources, targets, evidence, events } = detail;

  const baseline =
    action.status === "done" || action.status === "measured"
      ? await ImpactRepository.getBaseline(projectId, actionId)
      : null;
  const removedSources = new Set(
    sources.filter(isSourceRemoved).map((source) => source.id),
  );
  return {
    ...toRow(action, sources),
    steps: action.steps,
    factors: {
      demand: action.factorDemand,
      gap: action.factorGap,
      business: action.factorBusiness,
      confidence: action.factorConfidence,
    },
    sources: sources.map((source) => ({
      id: source.id,
      kind: source.kind,
      state: source.state,
      label: source.label,
      lastSeenAt: source.lastSeenAt,
      removed: removedSources.has(source.id),
    })),
    targets: targets.map((target) => ({
      id: target.id,
      kind: target.kind,
      label: target.label,
      promptId: target.promptId,
      url: target.url,
      keyword: target.keyword,
      removed: target.kind === "prompt" && target.promptId === null,
    })),
    evidence: evidence.map((row) => ({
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
    })),
    events: events.map((event) => ({
      id: event.id,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorKind: event.actorKind,
      actorUserId: event.actorUserId,
      actorLabel: event.actorLabel,
      reason: event.reason,
      note: event.note,
      createdAt: event.createdAt,
    })),
    baseline,
    nextStep: nextStepFor(action),
  };
}

export const GrowthActionService = {
  listActions,
  getAction,
  changeStatus,
  createAction,
  updateAction,
};
