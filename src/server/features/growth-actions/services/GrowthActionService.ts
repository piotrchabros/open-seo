import { groupBy, mapToObj, sortBy } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { ImpactRepository } from "@/server/features/growth-actions/repositories/ImpactRepository";
import { GrowthSettingsRepository } from "@/server/features/growth-actions/repositories/GrowthSettingsRepository";
import {
  isSourceRemoved,
  SYSTEM_ACTOR,
  type StoredAction,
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
import { settleRecheck } from "./actionRecheckJob";
import {
  recheckAction,
  startActionContent,
  submitActionIndexing,
} from "./actionSteps";
import { toEvidence, toFactors, toRow } from "./actionViews";
import { listAssignableMembers } from "./assignees";
import { changeStatus } from "./changeStatus";
import { createAction, updateAction } from "./editActions";
import { getIssuePages, getIssues } from "./growthIssues";
import { nextStepFor } from "./nextStep";
import { generateActionContent } from "./generateActionContent";
import { generateOutreachDraft, outreachDraftEstimate } from "./outreachDraft";
import { syncActions } from "./syncActions";

const REVIEW_STATUSES: GrowthActionStatus[] = ["proposed"];
const TASK_STATUSES: GrowthActionStatus[] = [
  "open",
  "in_progress",
  "done",
  "measured",
];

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

/** Syncs, then reads the actions the filters match, in the view's order. */
async function readList(input: z.infer<typeof growthActionListSchema>) {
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

  return {
    ordered:
      input.view === "review" ? sortReview(matching) : sortTasks(matching),
    sourcesByAction: groupBy(sources, (source) => source.actionId),
    counts,
    syncedAt,
  };
}

async function listActions(input: z.infer<typeof growthActionListSchema>) {
  const { ordered, sourcesByAction, counts, syncedAt } = await readList(input);
  return {
    actions: ordered.map((action) =>
      toRow(action, sourcesByAction[action.id] ?? []),
    ),
    counts,
    syncedAt,
  };
}

/** The list the app shows: rows with their factors, and evidence in Review. */
async function listActionsForApp(
  input: z.infer<typeof growthActionListSchema>,
) {
  const { ordered, sourcesByAction, counts, syncedAt } = await readList(input);
  const evidenceByAction = groupBy(
    input.view === "review"
      ? await GrowthActionRepository.listEvidence(input.projectId)
      : [],
    (row) => row.actionId,
  );
  return {
    actions: ordered.map((action) => {
      const sources = sourcesByAction[action.id] ?? [];
      return {
        ...toRow(action, sources),
        factors: toFactors(action),
        evidence: toEvidence(evidenceByAction[action.id] ?? [], sources),
      };
    }),
    counts,
    syncedAt,
  };
}

async function readAction(input: { projectId: string; actionId: string }) {
  const { projectId, actionId } = input;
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
  return {
    ...toRow(action, sources),
    steps: action.steps,
    factors: toFactors(action),
    sources: sources.map((source) => ({
      id: source.id,
      kind: source.kind,
      state: source.state,
      label: source.label,
      lastSeenAt: source.lastSeenAt,
      removed: isSourceRemoved(source),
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
    evidence: toEvidence(evidence, sources),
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
    recheck: {
      status: action.recheckStatus,
      outcome: action.recheckOutcome,
      message: action.recheckMessage,
      startedAt: action.recheckStartedAt,
      checkedAt: action.recheckedAt,
    },
    draftMarkdown: action.draftMarkdown,
    draftUpdatedAt: action.draftUpdatedAt,
    outreachDraftEstimate:
      action.type === "outreach" ? await outreachDraftEstimate() : null,
    nextStep: await nextStepFor({ projectId, action, sources, targets }),
  };
}

async function getAction(input: { projectId: string; actionId: string }) {
  // First, so the sync sees what a finished re-check left behind.
  const live = await settleRecheck(input.projectId, input.actionId);
  // The client polls every 3 s during a re-check, and a sync reads the whole
  // audit each time. The poll that finds it finished still syncs.
  if (!live) await syncActions(input.projectId, SYSTEM_ACTOR);
  return readAction(input);
}

export const GrowthActionService = {
  listActions,
  listActionsForApp,
  getAction,
  readAction,
  changeStatus,
  createAction,
  updateAction,
  startActionContent,
  submitActionIndexing,
  recheckAction,
  generateActionContent,
  generateOutreachDraft,
  listAssignableMembers,
  getIssues,
  getIssuePages,
};
