import { env } from "cloudflare:workers";
import { customerHasPaidPlan } from "@/server/billing/subscription";
import { AppError } from "@/server/lib/errors";
import {
  MONITOR_ALLOWED_FREQUENCIES,
  PAID_MONITORS,
  type MonitorType,
} from "@/types/schemas/monitoring";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { MonitoringCostService } from "./MonitoringCostService";
import { admitPaidRun, startMonitorRun } from "./scheduledMonitoring";

/** Monitors a "Run now" can start; the trackers have their own Run now. */
const RUNNABLE: readonly MonitorType[] = [
  "indexation",
  "search_console",
  "analytics",
  "backlinks",
  "performance",
  "ssl",
];

/**
 * Starts one manual run. A paid run costs at most `maxCostCredits`, the
 * figure the user confirmed; a higher estimate is refused as stale.
 */
async function runNow(input: {
  projectId: string;
  organizationId: string;
  monitor: MonitorType;
  maxCostCredits: number;
}) {
  if (!RUNNABLE.includes(input.monitor)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Run this monitor from its tracker instead.",
    );
  }
  const profile = await MonitoringRepository.getProfile(input.projectId);
  if (!profile?.enabled) {
    throw new AppError("VALIDATION_ERROR", "Turn on monitoring first.");
  }
  // One manual run at a time per monitor; a run lost for an hour no longer
  // blocks.
  if (
    await MonitoringRepository.hasRunningRun(
      input.projectId,
      input.monitor,
      new Date(Date.now() - 3_600_000).toISOString(),
    )
  ) {
    throw new AppError("VALIDATION_ERROR", "This monitor is already running.");
  }
  const schedule = await MonitoringRepository.getSchedule(
    input.projectId,
    input.monitor,
  );
  const frequency =
    schedule?.frequency ?? MONITOR_ALLOWED_FREQUENCIES[input.monitor][0];
  const paid = PAID_MONITORS.includes(input.monitor);
  let estimatedCredits = 0;
  if (paid) {
    estimatedCredits = (
      await MonitoringCostService.perRun(
        input.projectId,
        input.monitor,
        frequency,
      )
    ).credits;
    if (estimatedCredits > input.maxCostCredits) {
      throw new AppError("ESTIMATE_STALE");
    }
  }
  let hold = null;
  if (paid) {
    const { isHostedServerAuthMode } = await import("@/server/lib/runtime-env");
    const hosted = await isHostedServerAuthMode();
    if (hosted && !(await customerHasPaidPlan(input.organizationId))) {
      throw new AppError("PAYMENT_REQUIRED");
    }
    const admission = await admitPaidRun({
      organizationId: input.organizationId,
      projectId: input.projectId,
      profile,
      estimatedCredits,
      hosted,
    });
    if (!admission.ok) {
      throw new AppError(
        admission.reason === "project_limit"
          ? "PROJECT_LIMIT_EXCEEDED"
          : "INSUFFICIENT_CREDITS",
      );
    }
    hold = admission.hold;
  }
  const runId = await startMonitorRun(env, {
    projectId: input.projectId,
    monitor: input.monitor,
    trigger: "manual",
    estimatedCredits,
    hold,
  });
  return { runId, estimatedCredits };
}

/** Per-run cost of a paid monitor, for the Run now confirmation. */
async function runCost(projectId: string, monitor: MonitorType) {
  if (!PAID_MONITORS.includes(monitor)) return { credits: 0, usd: 0 };
  const schedule = await MonitoringRepository.getSchedule(projectId, monitor);
  return MonitoringCostService.perRun(
    projectId,
    monitor,
    schedule?.frequency ?? MONITOR_ALLOWED_FREQUENCIES[monitor][0],
  );
}

export const MonitoringRunService = { runNow, runCost };
