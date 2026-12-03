import { groupBy } from "remeda";
import { getMetricTallies } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import {
  ImpactComparisonRepository,
  type Comparison,
} from "@/server/features/growth-actions/repositories/ImpactComparisonRepository";
import { ImpactRepository } from "@/server/features/growth-actions/repositories/ImpactRepository";
import {
  brandedPromptIds,
  promptSums,
  promptValue,
  rankFigures,
  type RankCheck,
  type Tally,
} from "@/server/features/growth-actions/services/impactCapture";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";

// Fewer answers per side say little about a change.
const MIN_ANSWERS = 3;

type DueRow = Awaited<
  ReturnType<typeof ImpactComparisonRepository.listDue>
>[number];
type Reason = NonNullable<Comparison["reason"]>;

const completionDay = (row: DueRow) => row.doneAt.slice(0, 10);

/** The row closed as it is: stored before-values stay, nothing after. */
export function closeRow(row: DueRow, reason: Reason): Comparison {
  return {
    id: row.id,
    baselineId: row.baselineId,
    beforeValue: row.beforeValue,
    beforeSample: row.beforeSample,
    afterValue: null,
    afterSample: null,
    reason,
    status: "not_enough_data",
  };
}

/** Why a due row can no longer be compared, checked before anything is read. */
function closedReason(row: DueRow): Reason | null {
  if (row.actionStatus !== "done" && row.actionStatus !== "measured") {
    return "reopened";
  }
  if (row.targetId === null) return "target_removed";
  if (row.targetKind === "prompt" && row.promptId === null) {
    return "target_removed";
  }
  return null;
}

/**
 * Closes the due rows whose action was reopened or whose target is gone, and
 * returns the completion days and checkpoints of the rest.
 */
export async function settleDue(
  projectId: string,
): Promise<{ day: string; weeks: number; search: boolean }[]> {
  const now = new Date().toISOString();
  const due = await ImpactComparisonRepository.listDue(projectId, now);
  const closed: Comparison[] = [];
  const groups = new Map<
    string,
    { day: string; weeks: number; search: boolean }
  >();
  for (const row of due) {
    const reason = closedReason(row);
    if (reason) {
      closed.push(closeRow(row, reason));
      continue;
    }
    const group = {
      day: completionDay(row),
      weeks: row.weeks,
      search: row.targetKind === "page",
    };
    groups.set(`${group.day}|${group.weeks}|${group.search}`, group);
  }
  await ImpactComparisonRepository.saveComparisons(projectId, closed, now);
  return [...groups.values()];
}

/**
 * Compares the prompts and keywords of one completion day and checkpoint with
 * what is stored. A baseline is saved as soon as it is done.
 */
export async function compareStored(
  projectId: string,
  day: string,
  weeks: number,
): Promise<void> {
  const now = new Date().toISOString();
  const rows = (
    await ImpactComparisonRepository.listDue(projectId, now)
  ).filter(
    (row) =>
      row.targetKind !== "page" &&
      completionDay(row) === day &&
      row.weeks === weeks &&
      closedReason(row) === null,
  );
  if (rows.length === 0) return;
  const window = rows[0];
  const before = aiDayWindow(window.beforeFrom, window.beforeTo);
  const after = aiDayWindow(window.afterFrom, window.afterTo);
  const hasPrompts = rows.some((row) => row.targetKind === "prompt");
  const [beforeTallies, afterTallies] = hasPrompts
    ? await Promise.all(
        [before, after].map(({ start, end }) =>
          getMetricTallies({ projectId, start, end }),
        ),
      )
    : [[], []];
  const branded = hasPrompts
    ? await brandedPromptIds(projectId)
    : new Set<string>();
  // Keywords share their after window, so each is read once.
  const rankChecks = new Map<string, Promise<RankCheck[]>>();
  const afterChecks = (row: DueRow) => {
    const keyword = row.keyword ?? row.targetLabel;
    const cached = rankChecks.get(keyword);
    if (cached) return cached;
    const reading = ImpactRepository.listRankChecks({
      projectId,
      projectDomain: row.projectDomain,
      keyword,
      start: new Date(after.start),
      end: new Date(after.end),
    });
    rankChecks.set(keyword, reading);
    return reading;
  };
  for (const group of Object.values(groupBy(rows, (row) => row.baselineId))) {
    const comparisons: Comparison[] = [];
    for (const row of group) {
      comparisons.push(
        row.targetKind === "prompt"
          ? comparePrompt(
              row,
              beforeTallies,
              afterTallies,
              row.promptId !== null && branded.has(row.promptId),
            )
          : compareKeyword(row, await afterChecks(row)),
      );
    }
    await ImpactComparisonRepository.saveComparisons(
      projectId,
      comparisons,
      now,
    );
  }
}

const answeredEngines = (tallies: Tally[]) =>
  tallies.filter((tally) => tally.answered > 0).map((tally) => tally.engine);

/** Only the engines that answered on both sides count, so the sides are alike. */
function comparePrompt(
  row: DueRow,
  beforeTallies: Tally[],
  afterTallies: Tally[],
  branded: boolean,
): Comparison {
  const own = (tallies: Tally[]) =>
    tallies.filter((tally) => tally.promptId === row.promptId);
  const [beforeOwn, afterOwn] = [own(beforeTallies), own(afterTallies)];
  if (branded && promptSums([...beforeOwn, ...afterOwn]).answers === 0) {
    return {
      ...closeRow(row, "branded_prompt"),
      beforeValue: null,
      beforeSample: null,
    };
  }
  const afterEngines = answeredEngines(afterOwn);
  const shared = answeredEngines(beforeOwn).filter((engine) =>
    afterEngines.includes(engine),
  );
  const sameEngine = (tallies: Tally[]) =>
    tallies.filter((tally) => shared.includes(tally.engine));
  const beforeSums = promptSums(sameEngine(beforeOwn));
  const afterSums = promptSums(sameEngine(afterOwn));
  const metric =
    row.metric === "ai_citation_rate" ? row.metric : "ai_visibility";
  const enough =
    beforeSums.answers >= MIN_ANSWERS && afterSums.answers >= MIN_ANSWERS;
  const after = {
    afterValue: promptValue(afterSums, metric),
    afterSample: afterSums.answers,
  };
  return enough
    ? {
        id: row.id,
        baselineId: row.baselineId,
        beforeValue: promptValue(beforeSums, metric),
        beforeSample: beforeSums.answers,
        ...after,
        reason: null,
        status: "compared",
      }
    : {
        ...closeRow(row, "too_few_answers"),
        ...after,
      };
}

function compareKeyword(row: DueRow, checks: RankCheck[]): Comparison {
  const { value, sample } = rankFigures(checks);
  const enough = (row.beforeSample ?? 0) >= 1 && sample >= 1;
  return {
    id: row.id,
    baselineId: row.baselineId,
    beforeValue: row.beforeValue,
    beforeSample: row.beforeSample,
    afterValue: value,
    afterSample: sample,
    reason: enough ? null : "no_rank_data",
    status: enough ? "compared" : "not_enough_data",
  };
}

/** Marks every done action that has a compared measurement as measured. */
export async function markMeasured(projectId: string): Promise<void> {
  const actions = await ImpactComparisonRepository.listToMeasure(projectId);
  if (actions.length === 0) return;
  const now = new Date().toISOString();
  // An action someone changed in the meantime is skipped; the next run retries.
  await GrowthActionRepository.applyPlans(
    projectId,
    actions.map((action) => ({
      action,
      patch: { statusChangedAt: now, updatedAt: now },
      status: {
        to: "measured",
        reason: "measured",
        eventId: crypto.randomUUID(),
        actor: SYSTEM_ACTOR,
        note: null,
      },
      sourceUpdates: [],
      newSources: [],
      sourceWrite: null,
    })),
    now,
  );
}
