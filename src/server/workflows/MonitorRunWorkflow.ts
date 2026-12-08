import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { settleUsageCredits } from "@/server/billing/subscription";
import type { CollectorResult } from "@/server/features/monitoring/collectors/types";
import { MonitoringRepository } from "@/server/features/monitoring/repositories/MonitoringRepository";
import {
  evaluateStoredRun,
  storeRun,
} from "@/server/features/monitoring/services/evaluateRun";
import { sendMonitoringNotifications } from "@/server/features/monitoring/services/monitoringNotifications";
import type { MonitorRunParams } from "@/server/features/monitoring/services/scheduledMonitoring";
import { systemCustomer } from "@/server/features/monitoring/services/systemFindings";
import { describeError } from "@/server/lib/errors";
import { creditsForProviderUsd } from "@/shared/billing";
import { pgStep } from "./pgStep";

const COLLECT = {
  retries: {
    limit: 2,
    delay: "30 seconds" as const,
    backoff: "exponential" as const,
  },
  timeout: "10 minutes" as const,
};

/** collect → settle → store → evaluate → notify, each step keyed by runId. */
export class MonitorRunWorkflow extends WorkflowEntrypoint<
  Env,
  MonitorRunParams
> {
  async run(event: WorkflowEvent<MonitorRunParams>, step: WorkflowStep) {
    const { runId, hold } = event.payload;
    const setup = await pgStep(step, "load", undefined, async () => {
      const run = await MonitoringRepository.getRun(runId);
      if (!run || run.status !== "running") return null;
      return { projectId: run.projectId, monitor: run.monitor };
    });
    if (!setup) return;
    const { projectId } = setup;

    let result: CollectorResult;
    let organizationId = "";
    try {
      const collected = await pgStep(step, "collect", COLLECT, async () => {
        const { collectRun } =
          await import("@/server/features/monitoring/services/collectRun");
        return collectRun(runId);
      });
      result = collected.result;
      organizationId = collected.organizationId;
    } catch (error) {
      result = {
        snapshots: [],
        quality: "failed",
        costs: [],
        errorMessage: describeError(error),
      };
    }

    const creditsUsed = await pgStep(step, "settle", undefined, async () => {
      if (!hold) return 0;
      if (!organizationId) {
        organizationId =
          await MonitoringRepository.organizationIdForProject(projectId);
      }
      await settleUsageCredits({
        customer: systemCustomer(organizationId, projectId),
        hold,
        costs: result.costs,
      });
      return result.costs.reduce(
        (sum, c) => sum + creditsForProviderUsd(c.costUsd),
        0,
      );
    });

    await pgStep(step, "store", undefined, async () => {
      await storeRun({
        projectId,
        runId,
        snapshots: result.snapshots,
        quality: result.quality,
        creditsUsed,
        errorMessage: result.errorMessage ?? null,
        skipReason: result.skipReason ?? null,
      });
      return null;
    });
    const intents = await pgStep(step, "evaluate", undefined, () =>
      evaluateStoredRun({
        projectId,
        runId,
        quality: result.quality,
        skipReason: result.skipReason ?? null,
      }),
    );
    await pgStep(step, "notify", undefined, async () => {
      await sendMonitoringNotifications({ projectId, runId, intents });
      return null;
    });
  }
}
