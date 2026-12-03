import { env, type WorkflowStep } from "cloudflare:workers";
import { isDeepEqual } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import {
  finishGrowthJob,
  growthJobStopped,
} from "@/server/workflows/growthJobs";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP } from "@/server/workflows/stepConfigs";
import { changeStatus } from "./changeStatus";
import { checkPageForIssue, readRecheckScope } from "./recheckPages";
import { readSchemaOutcome, readSchemaTarget } from "./schemaRecheck";
import { syncActions } from "./syncActions";

const STOPPED_MESSAGE = "The re-check stopped before it finished. Try again.";
const SCOPE_MESSAGE = "This issue can no longer be re-checked.";

// A re-check reads at most 50 pages, about 13 minutes at the 15 s page timeout.
// A frozen step on Docker reports "running" for good, so give up well before
// the 12 h default.
const RECHECK_STUCK_AFTER_MS = 60 * 60_000;

type RecheckJob = { projectId: string; actionId: string; subjectId: string };
type Scope = NonNullable<Awaited<ReturnType<typeof readRecheckScope>>>;
type Result = Pick<
  Parameters<typeof GrowthActionRepository.saveRecheckResult>[0],
  "outcome" | "message"
>;

/**
 * Re-checks a technical action's affected pages, one free step per page, and
 * settles the action. Only when every page was read and none reports the
 * issue does the action change.
 */
export async function runActionRecheckJob(
  job: RecheckJob,
  step: WorkflowStep,
): Promise<void> {
  const { projectId, actionId, subjectId: recheckId } = job;
  try {
    const started = await pgStep(step, "start", FREE_STEP, async () => {
      const isOurs = await GrowthActionRepository.markRecheckRunning(
        projectId,
        actionId,
        recheckId,
      );
      if (!isOurs) return null;
      const project = await ProjectRepository.getProjectById(projectId);
      return {
        scope: await readScope(projectId, actionId),
        languageCode: project?.languageCode ?? "en",
      };
    });
    if (!started) return;

    const { scope, languageCode } = started;
    const result: Result = scope
      ? await checkPages(scope, languageCode, step)
      : { outcome: "failed", message: SCOPE_MESSAGE };
    await pgStep(step, "settle", FREE_STEP, async () => {
      await settle(job, scope, result);
      return null;
    });
  } catch (error) {
    await pgStep(step, "fail", FREE_STEP, async () => {
      await GrowthActionRepository.saveRecheckResult({
        projectId,
        actionId,
        recheckId,
        outcome: "failed",
        message: STOPPED_MESSAGE,
        now: new Date().toISOString(),
      });
      return null;
    });
    throw error;
  }
}

/** Null when the pages cannot be re-checked, so `urls` is never empty. */
async function readScope(
  projectId: string,
  actionId: string,
): Promise<Scope | null> {
  const [sources, targets] = await Promise.all([
    GrowthActionRepository.listSources(projectId, actionId),
    GrowthActionRepository.listTargets(projectId, actionId),
  ]);
  const scope = await readRecheckScope(projectId, sources, targets);
  return scope?.canRecheck ? scope : null;
}

async function checkPages(
  scope: Scope,
  languageCode: string,
  step: WorkflowStep,
): Promise<Result> {
  let detected = 0;
  for (const [i, url] of scope.urls.entries()) {
    const verdict = await pgStep(step, `page-${i}`, FREE_STEP, () =>
      checkPageForIssue(url, scope.issueType, languageCode),
    );
    if (verdict.result === "unreadable") {
      return {
        outcome: "failed",
        message: `${url} could not be checked. ${verdict.reason}`,
      };
    }
    if (verdict.result === "detected") detected += 1;
  }
  return detected > 0
    ? {
        outcome: "still_detected",
        message: `Still detected on ${detected} ${detected === 1 ? "page" : "pages"}.`,
      }
    : { outcome: "resolved", message: null };
}

/**
 * Writes the result once. A write that lost to a concurrent change throws, so
 * the step retries from what is stored then.
 */
async function settle(job: RecheckJob, scope: Scope | null, checked: Result) {
  const { projectId, actionId, subjectId: recheckId } = job;
  let result = checked;
  if (result.outcome === "resolved") {
    // A site audit or readiness check that finished meanwhile may report the
    // issue again, and resolving the action now would hide that.
    await syncActions(projectId, SYSTEM_ACTOR);
    const current = await readScope(projectId, actionId);
    if (!isDeepEqual(current, scope)) {
      result = {
        outcome: "failed",
        message: "The findings changed during the re-check. Try again.",
      };
    }
  }
  if (!(await saveOutcome(projectId, actionId, recheckId, result))) {
    throw new Error("The action changed during the re-check.");
  }
}

/**
 * Writes a result that itself decides the action: a resolved one completes an
 * open action. False when the write lost to a concurrent change.
 */
async function saveOutcome(
  projectId: string,
  actionId: string,
  recheckId: string,
  result: Result,
): Promise<boolean> {
  const [action] = await GrowthActionRepository.listActions(
    projectId,
    actionId,
  );
  // Settled by an earlier attempt, or taken over.
  if (action?.recheckId !== recheckId || action.recheckStatus === null) {
    return true;
  }

  const { status } = action;
  const now = new Date().toISOString();
  if (
    result.outcome === "resolved" &&
    (status === "open" || status === "in_progress")
  ) {
    const { skipped } = await changeStatus({
      projectId,
      actionIds: [actionId],
      to: "done",
      actor: SYSTEM_ACTOR,
      reason: "recheck_passed",
      patch: {
        problemResolvedAt: now,
        recheckStatus: null,
        recheckOutcome: "resolved",
        recheckMessage: null,
        recheckedAt: now,
      },
    });
    return skipped.length === 0;
  }
  return GrowthActionRepository.saveRecheckResult({
    projectId,
    actionId,
    recheckId,
    ...result,
    now,
    resolvedAtEvent:
      result.outcome === "resolved" &&
      (status === "done" || status === "measured")
        ? action.lastEventId
        : undefined,
  });
}

/**
 * On read: settles a schema re-check whose check is over, and fails any
 * re-check whose job stopped without settling it. A live one is left alone,
 * and every write loses to one that settled the re-check first. Resolves true
 * only while a re-check is still live; false when there is none or it was
 * settled.
 */
export async function settleRecheck(
  projectId: string,
  actionId: string,
): Promise<boolean> {
  const [action] = await GrowthActionRepository.listActions(
    projectId,
    actionId,
  );
  if (!action?.recheckStatus || !action.recheckId || !action.recheckStartedAt) {
    return false;
  }
  const { recheckId, recheckStartedAt } = action;
  const save = (result: Result) =>
    GrowthActionRepository.saveRecheckResult({
      projectId,
      actionId,
      recheckId,
      ...result,
      now: new Date().toISOString(),
    });
  const stoppedJob = () =>
    growthJobStopped(env, recheckId, recheckStartedAt, RECHECK_STUCK_AFTER_MS);
  const stopped: Result = { outcome: "failed", message: STOPPED_MESSAGE };

  if (action.type !== "schema") {
    if (!(await stoppedJob())) return true;
    await save(stopped);
    await finishGrowthJob(projectId, recheckId);
    return false;
  }

  const [sources, targets] = await Promise.all([
    GrowthActionRepository.listSources(projectId, actionId),
    GrowthActionRepository.listTargets(projectId, actionId),
  ]);
  const readOutcome = () =>
    readSchemaOutcome(action, recheckId, sources, targets);
  let result = await readOutcome();
  if (result === null || result === "running") {
    if (!(await stoppedJob())) return true;
    // It may have finished after the first read.
    result = await readOutcome();
  }
  if (result === null || result === "running") result = stopped;
  // A resolved recommendation completes its action in the next sync; without
  // one, nothing else does. A lost write leaves the re-check to the next read.
  if (
    result.outcome === "resolved" &&
    !(await readSchemaTarget(projectId, sources))
  ) {
    await saveOutcome(projectId, actionId, recheckId, result);
  } else {
    await save(result);
  }
  return false;
}
