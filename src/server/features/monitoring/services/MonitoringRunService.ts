import { env } from "cloudflare:workers";
import { customerHasPaidPlan } from "@/server/billing/subscription";
import { AppError } from "@/server/lib/errors";
import { creditsPerRun } from "@/shared/monitoring/cost";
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
  const schedule = await MonitoringRepository.getSchedule(
    input.projectId,
    input.monitor,
  );
  const frequency =
    schedule?.frequency ?? MONITOR_ALLOWED_FREQUENCIES[input.monitor][0];
  const paid = PAID_MONITORS.includes(input.monitor);
  let estimatedCredits = 0;
  if (paid) {
    const estimate = await MonitoringCostService.estimate(input.projectId, {
      monitors: [{ type: input.monitor, enabled: true, frequency }],
    });
    estimatedCredits = creditsPerRun(estimate.totalMonthlyCredits, frequency);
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

/** Per-run credits of a paid monitor, for the Run now confirmation. */
async function runCost(projectId: string, monitor: MonitorType) {
  if (!PAID_MONITORS.includes(monitor)) return 0;
  const schedule = await MonitoringRepository.getSchedule(projectId, monitor);
  const frequency =
    schedule?.frequency ?? MONITOR_ALLOWED_FREQUENCIES[monitor][0];
  const estimate = await MonitoringCostService.estimate(projectId, {
    monitors: [{ type: monitor, enabled: true, frequency }],
  });
  return creditsPerRun(estimate.totalMonthlyCredits, frequency);
}

export const MonitoringRunService = { runNow, runCost };
