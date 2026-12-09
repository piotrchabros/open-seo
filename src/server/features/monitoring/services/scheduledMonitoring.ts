import {
  customerHasPaidPlan,
  finalizeHold,
  getOrCreateOrganizationCustomer,
  reserveUsageCredits,
  type UsageCreditHold,
} from "@/server/billing/subscription";
import { AppError, describeError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { startWorkflow } from "@/server/lib/startWorkflow";
import {
  PAID_MONITORS,
  type MonitorType,
  type SkipReason,
} from "@/types/schemas/monitoring";
import {
  MonitoringRepository,
  type MonitoringProfile,
  type MonitorSchedule,
} from "../repositories/MonitoringRepository";
import { MonitoringCostService } from "./MonitoringCostService";
import { nextCheckAt } from "./monitorSchedule";
import { startPriorityRun } from "./rankingsMonitor";
import { applyCreditLimitFinding, systemCustomer } from "./systemFindings";

// Cron body for the */5 tick: claims due monitor schedules and starts one
// MonitorRunWorkflow per run. Rankings and AI Visibility are measured by
// their trackers' own runs, so their schedules start no workflow here.

const DUE_LIMIT = 50;
const TICK_DEADLINE_MS = 3 * 60_000;
/** A paid run's credit hold outlives the run (Autumn's longest lock). */
const MONITOR_RUN_HOLD_TTL_MS = 24 * 60 * 60_000 - 60_000;

/** Monitors whose measurements come from a workflow run. */
const WORKFLOW_MONITORS: readonly MonitorType[] = [
  "indexation",
  "search_console",
  "analytics",
  "backlinks",
  "performance",
  "ssl",
];

export type MonitorRunParams = {
  runId: string;
  hold: UsageCreditHold | null;
};

async function recordSkippedRun(input: {
  schedule: MonitorSchedule;
  reason: SkipReason;
  estimatedCredits: number;
}) {
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await MonitoringRepository.insertRun({
    id: runId,
    projectId: input.schedule.projectId,
    monitor: input.schedule.monitor,
    trigger: "scheduled",
    status: "skipped",
    startedAt: now,
    finishedAt: now,
    errorMessage: input.reason,
    estimatedCredits: input.estimatedCredits,
  });
  await MonitoringRepository.recordSkip(
    input.schedule.projectId,
    input.schedule.id,
    input.reason,
  );
  return runId;
}

/**
 * Checks the per-project limit and, when hosted, holds the run's estimated
 * credits for the whole run so it is never charged in part. Returns the hold,
 * or the reason the run cannot start. No provider call happens before this.
 */
export async function admitPaidRun(input: {
  organizationId: string;
  projectId: string;
  profile: MonitoringProfile;
  estimatedCredits: number;
  hosted: boolean;
}): Promise<
  { ok: true; hold: UsageCreditHold | null } | { ok: false; reason: SkipReason }
> {
  if (!input.hosted) return { ok: true, hold: null };
  if (input.profile.monthlyCreditLimit !== null) {
    const used = await MonitoringRepository.creditsUsedThisMonth(
      input.projectId,
      new Date(),
    );
    if (used + input.estimatedCredits > input.profile.monthlyCreditLimit) {
      return { ok: false, reason: "project_limit" };
    }
  }
  const customer = systemCustomer(input.organizationId, input.projectId);
  try {
    const billingCustomer = await getOrCreateOrganizationCustomer(customer);
    const {
      holds: [hold],
      refusedCalls,
    } = await reserveUsageCredits({
      customer,
      customerId: billingCustomer.id,
      // Never a zero hold: settlement runs only against a hold, and charges
      // provider cost above it.
      callCredits: [Math.max(1, input.estimatedCredits)],
      ttlMs: MONITOR_RUN_HOLD_TTL_MS,
    });
    if (!hold || refusedCalls.length > 0) {
      return { ok: false, reason: "insufficient_credits" };
    }
    return { ok: true, hold };
  } catch (error) {
    if (error instanceof AppError && error.code === "INSUFFICIENT_CREDITS") {
      return { ok: false, reason: "insufficient_credits" };
    }
    throw error;
  }
}

/** Inserts a running run and starts its workflow. */
export async function startMonitorRun(
  env: Env,
  input: {
    projectId: string;
    monitor: MonitorType;
    trigger: "scheduled" | "manual";
    estimatedCredits: number;
    hold: UsageCreditHold | null;
  },
) {
  const runId = crypto.randomUUID();
  await MonitoringRepository.insertRun({
    id: runId,
    projectId: input.projectId,
    monitor: input.monitor,
    trigger: input.trigger,
    status: "running",
    startedAt: new Date().toISOString(),
    estimatedCredits: input.estimatedCredits,
  });
  try {
    await startWorkflow<MonitorRunParams>(
      env.MONITOR_RUN_WORKFLOW,
      { id: runId, params: { runId, hold: input.hold } },
      "monitor-run",
    );
  } catch (error) {
    // Nothing ran, so nothing is charged.
    if (input.hold)
      await finalizeHold(input.hold, 0, { reason: "not_started" });
    await MonitoringRepository.updateRun(input.projectId, runId, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      errorMessage: describeError(error),
    });
    throw error;
  }
  return runId;
}

export async function runScheduledMonitoring(env: Env) {
  const now = new Date();
  const due = await MonitoringRepository.getDueSchedules(
    now.toISOString(),
    DUE_LIMIT,
  );
  if (due.length === 0) return;
  const hosted = await isHostedServerAuthMode();
  const paidPlans = new Map<string, Promise<boolean>>();
  const hasPaidPlan = (organizationId: string) => {
    let check = paidPlans.get(organizationId);
    if (!check) {
      check = customerHasPaidPlan(organizationId, { retryDenied: true });
      paidPlans.set(organizationId, check);
    }
    return check;
  };
  const assetCounts = new Map<string, number>();
  const deadline = Date.now() + TICK_DEADLINE_MS;
  const summary = { started: 0, skipped: 0, lostClaims: 0, errors: 0 };

  for (const { schedule, profile, organizationId } of due) {
    if (Date.now() >= deadline) break;
    try {
      if (!schedule.nextCheckAt) continue;
      const claimed = await MonitoringRepository.claimSchedule({
        id: schedule.id,
        projectId: schedule.projectId,
        expectedNextCheckAt: schedule.nextCheckAt,
        nextCheckAt: nextCheckAt(now, schedule.frequency, profile.timezone),
      });
      if (!claimed) {
        summary.lostClaims++;
        continue;
      }
      // Priority keywords: a tracker subset run, billed by the tracker.
      if (schedule.monitor === "rankings_priority") {
        if (hosted && !(await hasPaidPlan(organizationId))) {
          summary.skipped++;
          await recordSkippedRun({
            schedule,
            reason: "plan_required",
            estimatedCredits: schedule.lastEstimatedCredits ?? 0,
          });
          continue;
        }
        const priorityCredits = schedule.lastEstimatedCredits ?? 0;
        if (
          hosted &&
          profile.monthlyCreditLimit !== null &&
          (await MonitoringRepository.creditsUsedThisMonth(
            schedule.projectId,
            new Date(),
          )) +
            priorityCredits >
            profile.monthlyCreditLimit
        ) {
          summary.skipped++;
          const runId = await recordSkippedRun({
            schedule,
            reason: "project_limit",
            estimatedCredits: priorityCredits,
          });
          await applyCreditLimitFinding({
            projectId: schedule.projectId,
            runId,
            monitor: schedule.monitor,
            reason: "project_limit",
          });
          continue;
        }
        summary.started += await startPriorityRun(env, {
          projectId: schedule.projectId,
          organizationId,
        });
        continue;
      }
      // Other tracker-driven monitors: the tracker's own runs are evaluated.
      if (!WORKFLOW_MONITORS.includes(schedule.monitor)) continue;

      const paid = PAID_MONITORS.includes(schedule.monitor);
      // Priced now, not from setup: assets and marks change after saving.
      const estimatedCredits = paid
        ? (
            await MonitoringCostService.perRun(
              schedule.projectId,
              schedule.monitor,
              schedule.frequency,
            )
          ).credits
        : 0;
      const skip = async (reason: SkipReason) => {
        summary.skipped++;
        const runId = await recordSkippedRun({
          schedule,
          reason,
          estimatedCredits,
        });
        if (reason === "project_limit" || reason === "insufficient_credits") {
          await applyCreditLimitFinding({
            projectId: schedule.projectId,
            runId,
            monitor: schedule.monitor,
            reason,
          });
        }
      };

      if (schedule.monitor === "performance") {
        let count = assetCounts.get(schedule.projectId);
        if (count === undefined) {
          count = (await MonitoringRepository.getAssets(schedule.projectId))
            .length;
          assetCounts.set(schedule.projectId, count);
        }
        if (count === 0) {
          await skip("no_assets");
          continue;
        }
      }
      let hold: UsageCreditHold | null = null;
      if (paid) {
        if (hosted && !(await hasPaidPlan(organizationId))) {
          await skip("plan_required");
          continue;
        }
        const admission = await admitPaidRun({
          organizationId,
          projectId: schedule.projectId,
          profile,
          estimatedCredits,
          hosted,
        });
        if (!admission.ok) {
          await skip(admission.reason);
          continue;
        }
        hold = admission.hold;
      }
      await MonitoringRepository.updateSchedule(
        schedule.projectId,
        schedule.id,
        {
          lastSkipReason: null,
        },
      );
      await startMonitorRun(env, {
        projectId: schedule.projectId,
        monitor: schedule.monitor,
        trigger: "scheduled",
        estimatedCredits,
        hold,
      });
      summary.started++;
    } catch (error) {
      summary.errors++;
      console.error(
        `[monitoring] schedule ${schedule.id} (${schedule.monitor}) failed: ${describeError(error)}`,
      );
    }
  }
  console.log({ event: "monitoring_scheduler_tick", ...summary });
}
