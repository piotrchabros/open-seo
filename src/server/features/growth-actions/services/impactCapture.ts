import { env } from "cloudflare:workers";
import { groupBy, sumBy } from "remeda";
import { getMetricTallies } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { aiPromptIsBranded } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import {
  ImpactRepository,
  type BeforeValue,
} from "@/server/features/growth-actions/repositories/ImpactRepository";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { PromptClassificationRepository } from "@/server/features/prompt-intelligence/repositories/PromptClassificationRepository";
import {
  findLiveRecentGrowthJob,
  startGrowthJob,
} from "@/server/workflows/growthJobs";
import { ownBrandName } from "@/shared/ai-visibility";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";

const CHECKPOINT_WEEKS = [2, 4, 8];
const DAY_MS = 86_400_000;
const LIVE_JOB_MS = 10 * 60_000;
// Each project captures in its own GrowthJobWorkflow instance; the cron only starts them.
const CAPTURE_MAX_STARTS = 500;

type Target = Awaited<
  ReturnType<typeof ImpactRepository.listMissing>
>[number]["target"];
type Checkpoint = Awaited<ReturnType<typeof loadCheckpoints>>[number];
type Measured = Pick<BeforeValue, "metric" | "beforeValue" | "beforeSample"> &
  Partial<Pick<BeforeValue, "reason">>;
export type Tally = Checkpoint["tallies"][number];
export type RankCheck = Awaited<
  ReturnType<typeof ImpactRepository.listRankChecks>
>[number];

const addDays = (day: string, delta: number) =>
  new Date(Date.parse(day) + delta * DAY_MS).toISOString().slice(0, 10);

/** One decimal, as in the AI visibility metrics. Null without a sample. */
const ratio = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 10) / 10 : null;

export function promptSums(rows: Tally[]) {
  return {
    answers: sumBy(rows, (row) => row.answered),
    mentions: sumBy(rows, (row) => row.mentions),
    citations: sumBy(rows, (row) => row.citations),
  };
}

export function promptValue(
  sums: ReturnType<typeof promptSums>,
  metric: "ai_visibility" | "ai_citation_rate",
) {
  const part = metric === "ai_visibility" ? sums.mentions : sums.citations;
  return ratio(part * 100, sums.answers);
}

/**
 * The prompts that name the project's brand, as the app labels them now. Their
 * answers are part of no visibility metric.
 */
export async function brandedPromptIds(
  projectId: string,
): Promise<Set<string>> {
  const [project, prompts] = await Promise.all([
    ProjectRepository.getProjectById(projectId),
    PromptClassificationRepository.listForProject(projectId),
  ]);
  if (!project) return new Set();
  const own = { name: ownBrandName(project), domain: project.domain ?? "" };
  return new Set(
    prompts
      .filter((prompt) => aiPromptIsBranded(prompt.text, own))
      .map((prompt) => prompt.id),
  );
}

/** Checks that did not find the site count in the sample, not in the value. */
export function rankFigures(checks: RankCheck[]) {
  const positions = checks.flatMap((check) => check.position ?? []);
  return {
    value: ratio(
      sumBy(positions, (position) => position),
      positions.length,
    ),
    sample: checks.length,
  };
}

/**
 * Writes the measurements of every baseline that has none, and returns how many
 * baselines it wrote. A baseline that fails is logged and stays missing. Throws
 * only when all of them failed.
 */
export async function captureMissingBaselines(
  projectId: string,
): Promise<number> {
  const missing = await ImpactRepository.listMissing(projectId);
  const baselines = Object.values(groupBy(missing, (row) => row.baselineId));
  const withPrompts = missing.some((row) => row.target.promptId !== null);
  const branded = withPrompts
    ? await brandedPromptIds(projectId)
    : new Set<string>();
  // Actions completed in bulk share their day's windows and answers.
  const checkpointsByDay = new Map<
    string,
    ReturnType<typeof loadCheckpoints>
  >();
  let captured = 0;
  let lastError: unknown;
  for (const rows of baselines) {
    const { baselineId, doneAt, projectDomain } = rows[0];
    const day = doneAt.slice(0, 10);
    try {
      const loading =
        checkpointsByDay.get(day) ??
        loadCheckpoints(projectId, day, withPrompts);
      checkpointsByDay.set(day, loading);
      const checkpoints = await loading;
      const values: BeforeValue[] = [];
      for (const { target } of rows) {
        values.push(
          ...(await targetValues(
            { projectId, projectDomain },
            day,
            target,
            checkpoints,
            branded,
          )),
        );
      }
      await ImpactRepository.saveMeasurements({
        projectId,
        baselineId,
        rows: values,
        searchFinalizedAt: null,
      });
      captured += 1;
    } catch (error) {
      lastError = error;
      console.error("growth_actions.baseline_failed", baselineId, error);
    }
  }
  if (baselines.length > 0 && captured === 0) throw lastError;
  return captured;
}

/** The windows around a completion day, both sides in inclusive UTC days. */
export function checkpointWindows(day: string) {
  return CHECKPOINT_WEEKS.map((weeks) => ({
    weeks,
    window: {
      beforeFrom: addDays(day, 1 - weeks * 7),
      beforeTo: day,
      afterFrom: addDays(day, 1),
      afterTo: addDays(day, weeks * 7),
    },
  }));
}

/** The checkpoints of a completion day with the answers before it. */
async function loadCheckpoints(
  projectId: string,
  day: string,
  withPrompts: boolean,
) {
  return Promise.all(
    checkpointWindows(day).map(async ({ weeks, window }) => {
      const { start, end } = aiDayWindow(window.beforeFrom, window.beforeTo);
      return {
        weeks,
        window,
        tallies: withPrompts
          ? await getMetricTallies({ projectId, start, end })
          : [],
      };
    }),
  );
}

async function targetValues(
  project: { projectId: string; projectDomain: string | null },
  day: string,
  target: Target,
  checkpoints: Checkpoint[],
  branded: Set<string>,
): Promise<BeforeValue[]> {
  // One read for the longest window, which contains the shorter ones.
  const { start, end } = aiDayWindow(
    addDays(day, 1 - Math.max(...CHECKPOINT_WEEKS) * 7),
    day,
  );
  const checks =
    target.kind === "keyword"
      ? await ImpactRepository.listRankChecks({
          ...project,
          keyword: target.keyword ?? target.label,
          start: new Date(start),
          end: new Date(end),
        })
      : [];
  // Search Console reports a day about three days late.
  const lagDays = target.kind === "page" ? 4 : 1;
  return checkpoints.flatMap((checkpoint) =>
    measure(target, checkpoint, checks, branded).map((measured) => ({
      targetId: target.id,
      targetKey: target.targetKey,
      targetLabel: target.label,
      weeks: checkpoint.weeks,
      ...checkpoint.window,
      reason: null,
      ...measured,
      dueAt: `${addDays(checkpoint.window.afterTo, lagDays)}T00:00:00.000Z`,
    })),
  );
}

function measure(
  target: Target,
  { window, tallies }: Checkpoint,
  checks: RankCheck[],
  branded: Set<string>,
): Measured[] {
  switch (target.kind) {
    case "prompt": {
      const sums = promptSums(
        tallies.filter((row) => row.promptId === target.promptId),
      );
      const isBranded =
        sums.answers === 0 &&
        target.promptId !== null &&
        branded.has(target.promptId);
      // The answers of a deleted or branded prompt are unknown, not zero.
      const beforeSample =
        target.promptId === null || isBranded ? null : sums.answers;
      return (["ai_visibility", "ai_citation_rate"] as const).map((metric) => ({
        metric,
        beforeValue: promptValue(sums, metric),
        beforeSample,
        reason: isBranded ? "branded_prompt" : null,
      }));
    }
    case "keyword": {
      const { value, sample } = rankFigures(
        checks.filter(
          (check) => check.startedAt.slice(0, 10) >= window.beforeFrom,
        ),
      );
      return [
        { metric: "rank_position", beforeValue: value, beforeSample: sample },
      ];
    }
    case "page":
      // The impactCapture job looks these up.
      return (["gsc_clicks", "gsc_impressions", "gsc_position"] as const).map(
        (metric) => ({ metric, beforeValue: null, beforeSample: null }),
      );
  }
}

/**
 * Runs after a completion: captures what is stored and starts the job for the
 * Search Console values. Logs a failure instead of throwing; the daily run
 * captures what is missing.
 */
export async function captureImpactQuietly(projectId: string): Promise<void> {
  try {
    await captureMissingBaselines(projectId);
    const project = await ProjectRepository.getProjectById(projectId);
    if (project) await startImpactCapture(projectId, project.organizationId);
  } catch (error) {
    console.error("growth_actions.impact_capture_failed", projectId, error);
  }
}

/** Daily: projects with baselines to repair or Search Console values to fetch. */
export async function startDueImpactCaptures(): Promise<void> {
  const due = await ImpactRepository.listDueProjects(CAPTURE_MAX_STARTS);
  for (const { projectId, organizationId } of due) {
    try {
      await startImpactCapture(projectId, organizationId);
    } catch (error) {
      // The engine refused: stop; the rest stay due tomorrow.
      console.error(
        "growth_actions.impact_capture_start_failed",
        projectId,
        error,
      );
      break;
    }
  }
}

/** Skipped while a job runs: the next daily run captures what it misses. */
async function startImpactCapture(projectId: string, organizationId: string) {
  const live = await findLiveRecentGrowthJob(
    env,
    projectId,
    "impactCapture",
    LIVE_JOB_MS,
  );
  if (live) return;
  await startGrowthJob(env, {
    kind: "impactCapture",
    projectId,
    organizationId,
    subjectId: crypto.randomUUID(),
  });
}
