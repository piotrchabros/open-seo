import type { WorkflowStep } from "cloudflare:workers";
import { groupBy } from "remeda";
import { ImpactRepository } from "@/server/features/growth-actions/repositories/ImpactRepository";
import { captureMissingBaselines } from "@/server/features/growth-actions/services/impactCapture";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP } from "@/server/workflows/stepConfigs";
import { actionUrlKey } from "@/shared/action-keys";

// Search Console reports a day about three days late.
const SEARCH_FINAL_AFTER_MS = 3 * 86_400_000;
// The most rows Search Console returns per request.
const SEARCH_PAGE_ROWS = 25_000;

type SearchRow = Awaited<
  ReturnType<typeof ImpactRepository.listSearchPending>
>[number];

const completionDay = (row: SearchRow) => row.doneAt.slice(0, 10);

/**
 * Repairs missing baselines, then fetches the Search Console before-values of
 * every completion day that is not final yet. A completion and the daily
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
      values.push(...(await lookUpWindow(projectId, rows)));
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

/** Fills rows that share one window. The sample is the page's impressions. */
async function lookUpWindow(
  projectId: string,
  rows: SearchRow[],
): Promise<SearchRow[]> {
  const totals = new Map(
    rows.map((row) => [
      row.targetKey,
      { clicks: 0, impressions: 0, positions: 0 },
    ]),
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
      startDate: rows[0].beforeFrom,
      endDate: rows[0].beforeTo,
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
  return rows.map((row) => {
    const total = totals.get(row.targetKey);
    return {
      ...row,
      beforeValue: total?.impressions ? searchValue(row.metric, total) : null,
      beforeSample: total?.impressions ?? 0,
      reason: null,
    };
  });
}

function searchValue(
  metric: SearchRow["metric"],
  total: { clicks: number; impressions: number; positions: number },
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
