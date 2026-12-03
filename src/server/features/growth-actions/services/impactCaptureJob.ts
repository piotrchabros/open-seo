import type { WorkflowStep } from "cloudflare:workers";
import { groupBy, partition } from "remeda";
import {
  ImpactComparisonRepository,
  type Comparison,
} from "@/server/features/growth-actions/repositories/ImpactComparisonRepository";
import { ImpactRepository } from "@/server/features/growth-actions/repositories/ImpactRepository";
import { captureMissingBaselines } from "@/server/features/growth-actions/services/impactCapture";
import {
  closeRow,
  compareStored,
  markMeasured,
  settleDue,
} from "@/server/features/growth-actions/services/impactCompare";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP } from "@/server/workflows/stepConfigs";
import { actionUrlKey } from "@/shared/action-keys";

const DAY_MS = 86_400_000;
// Search Console reports a day about three days late.
const SEARCH_FINAL_AFTER_MS = 3 * DAY_MS;
// A comparison that Search Console cannot answer this long after it came due is given up.
const SEARCH_GRACE_MS = 7 * DAY_MS;
// Fewer impressions on both sides say little about a change.
const MIN_IMPRESSIONS = 50;
// The most rows Search Console returns per request.
const SEARCH_PAGE_ROWS = 25_000;

type SearchRow = Awaited<
  ReturnType<typeof ImpactRepository.listSearchPending>
>[number];
type Totals = { clicks: number; impressions: number; positions: number };

const completionDay = (row: { doneAt: string }) => row.doneAt.slice(0, 10);

/**
 * Repairs missing baselines, fetches the Search Console before-values of every
 * completion day that is not final yet, then compares the measurements that
 * came due and marks their actions measured. A completion and the daily
 * maintenance start it; a step that fails is logged and the next daily run
 * repeats it.
 */
export async function runImpactCaptureJob(
  { projectId }: { projectId: string },
  step: WorkflowStep,
): Promise<void> {
  try {
    await pgStep(step, "repair-baselines", FREE_STEP, () =>
      captureMissingBaselines(projectId),
    );
  } catch (error) {
    console.error("growth_actions.baseline_repair_failed", projectId, error);
  }
  const days = await pgStep(step, "list-search-days", FREE_STEP, async () => {
    const pending = await ImpactRepository.listSearchPending(projectId);
    return [...new Set(pending.map(completionDay))];
  });
  for (const day of days) {
    try {
      await pgStep(step, `capture-search-${day}`, FREE_STEP, async () => {
        await captureSearchValues(projectId, day);
        return null;
      });
    } catch (error) {
      console.error(
        "growth_actions.search_capture_failed",
        projectId,
        day,
        error,
      );
    }
  }
  await compareDue(projectId, step);
}

async function compareDue(projectId: string, step: WorkflowStep) {
  let groups: Awaited<ReturnType<typeof settleDue>> = [];
  try {
    groups = await pgStep(step, "settle-due", FREE_STEP, () =>
      settleDue(projectId),
    );
  } catch (error) {
    console.error("growth_actions.settle_due_failed", projectId, error);
  }
  for (const { day, weeks, search } of groups) {
    const name = `${search ? "compare-search" : "compare-stored"}-${day}-${weeks}`;
    try {
      await pgStep(step, name, FREE_STEP, async () => {
        if (search) await compareSearch(projectId, day, weeks);
        else await compareStored(projectId, day, weeks);
        return null;
      });
    } catch (error) {
      console.error("growth_actions.compare_failed", projectId, name, error);
    }
  }
  try {
    await pgStep(step, "mark-measured", FREE_STEP, async () => {
      await markMeasured(projectId);
      return null;
    });
  } catch (error) {
    console.error("growth_actions.mark_measured_failed", projectId, error);
  }
}

async function captureSearchValues(projectId: string, day: string) {
  const now = new Date().toISOString();
  const isFinal =
    Date.parse(now.slice(0, 10)) - Date.parse(day) >= SEARCH_FINAL_AFTER_MS;
  const pending = (await ImpactRepository.listSearchPending(projectId)).filter(
    (row) => completionDay(row) === day,
  );
  let searchFinalizedAt = isFinal ? now : null;
  let values: SearchRow[] = [];
  try {
    // One window at a time: each response can hold 25,000 rows.
    for (const rows of Object.values(groupBy(pending, (row) => row.weeks))) {
      const { beforeFrom, beforeTo } = rows[0];
      const totals = await lookUpWindow(
        projectId,
        { from: beforeFrom, to: beforeTo },
        rows.map((row) => row.targetKey),
      );
      values.push(
        ...rows.map((row) => {
          const { value, sample } = figures(
            row.metric,
            totals.get(row.targetKey),
          );
          return {
            ...row,
            beforeValue: value,
            beforeSample: sample,
            reason: null,
          };
        }),
      );
    }
  } catch (error) {
    if (
      !(error instanceof GscNotConnectedError) &&
      !isExpectedGrantFailure(error)
    ) {
      throw error;
    }
    // A null sample keeps the values an earlier run stored.
    searchFinalizedAt = null;
    values = pending.map((row) => ({
      ...row,
      beforeValue: null,
      beforeSample: null,
      reason: "not_connected",
    }));
  }
  for (const [baselineId, rows] of Object.entries(
    groupBy(values, (row) => row.baselineId),
  )) {
    await ImpactRepository.saveMeasurements({
      projectId,
      baselineId,
      rows,
      searchFinalizedAt,
    });
  }
}

/**
 * Compares the pages of one completion day and checkpoint. Without a connection
 * they are closed. While Search Console fails they wait, for a week at most.
 */
async function compareSearch(projectId: string, day: string, weeks: number) {
  const now = new Date().toISOString();
  const due = (await ImpactComparisonRepository.listDue(projectId, now)).filter(
    (row) =>
      row.targetKind === "page" &&
      completionDay(row) === day &&
      row.weeks === weeks,
  );
  const givenUp = (row: (typeof due)[number]) =>
    Date.parse(now) > Date.parse(row.dueAt) + SEARCH_GRACE_MS;
  const save = (rows: Comparison[]) =>
    ImpactComparisonRepository.saveComparisons(projectId, rows, now);
  const close = (rows: typeof due) =>
    save(rows.map((row) => closeRow(row, "not_connected")));
  if (due.length === 0) return;
  let totals: Map<string, Totals>;
  try {
    totals = await lookUpWindow(
      projectId,
      { from: due[0].afterFrom, to: due[0].afterTo },
      due.map((row) => row.targetKey),
    );
  } catch (error) {
    if (error instanceof GscNotConnectedError) return close(due);
    await close(due.filter(givenUp));
    if (due.every(givenUp)) return;
    if (!isExpectedGrantFailure(error)) throw error;
    console.error("growth_actions.search_compare_failed", projectId, error);
    return;
  }
  // Without final before-values there is nothing to compare yet.
  const [ready, waiting] = partition(
    due,
    (row) => row.searchFinalizedAt !== null,
  );
  await close(waiting.filter(givenUp));
  await save(
    ready.map((row) => {
      const after = figures(row.metric, totals.get(row.targetKey));
      const beforeImpressions = row.beforeSample ?? 0;
      const enough =
        (beforeImpressions >= MIN_IMPRESSIONS ||
          after.sample >= MIN_IMPRESSIONS) &&
        (row.metric !== "gsc_position" ||
          (beforeImpressions > 0 && after.sample > 0));
      return {
        id: row.id,
        baselineId: row.baselineId,
        beforeValue: row.beforeValue,
        beforeSample: row.beforeSample,
        afterValue: after.value,
        afterSample: after.sample,
        reason: enough ? null : "no_impressions",
        status: enough ? "compared" : "not_enough_data",
      };
    }),
  );
}

/** The pages' totals over one window; a variant of a URL counts with its page. */
async function lookUpWindow(
  projectId: string,
  window: { from: string; to: string },
  targetKeys: string[],
): Promise<Map<string, Totals>> {
  const totals = new Map(
    targetKeys.map((key) => [key, { clicks: 0, impressions: 0, positions: 0 }]),
  );
  let fetched = SEARCH_PAGE_ROWS;
  // Only a full response can have more rows after it.
  for (
    let startRow = 0;
    fetched === SEARCH_PAGE_ROWS;
    startRow += SEARCH_PAGE_ROWS
  ) {
    const result = await GscService.getPerformance({
      projectId,
      startDate: window.from,
      endDate: window.to,
      dimensions: ["page"],
      rowLimit: SEARCH_PAGE_ROWS,
      startRow,
    });
    fetched = result.rows.length;
    // Variants of one URL, such as with and without www, count together.
    for (const row of result.rows) {
      const total = totals.get(actionUrlKey(row.keys?.[0] ?? "") ?? "");
      if (!total) continue;
      total.clicks += row.clicks;
      total.impressions += row.impressions;
      total.positions += row.position * row.impressions;
    }
  }
  return totals;
}

/** The sample is the page's impressions; without any the value is missing, not 0. */
function figures(metric: SearchRow["metric"], total: Totals | undefined) {
  return {
    value: total?.impressions ? searchValue(metric, total) : null,
    sample: total?.impressions ?? 0,
  };
}

function searchValue(
  metric: SearchRow["metric"],
  total: Totals,
): number | null {
  switch (metric) {
    case "gsc_clicks":
      return total.clicks;
    case "gsc_impressions":
      return total.impressions;
    case "gsc_position":
      return Math.round((total.positions / total.impressions) * 10) / 10;
    default:
      return null;
  }
}
