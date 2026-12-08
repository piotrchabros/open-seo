import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import { COLLECTORS } from "../collectors";
import type { CollectorResult } from "../collectors/types";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { systemCustomer } from "./systemFindings";

/** Runs the collector of a run's monitor. Throws to let the step retry. */
export async function collectRun(
  runId: string,
): Promise<{ organizationId: string; result: CollectorResult }> {
  const run = await MonitoringRepository.getRun(runId);
  if (!run) throw new AppError("NOT_FOUND");
  const [project] = await db
    .select({
      organizationId: projects.organizationId,
      domain: projects.domain,
    })
    .from(projects)
    .where(eq(projects.id, run.projectId))
    .limit(1);
  const profile = await MonitoringRepository.getProfile(run.projectId);
  if (!project || !profile) throw new AppError("NOT_FOUND");
  const collector = COLLECTORS[run.monitor];
  if (!collector) {
    return {
      organizationId: project.organizationId,
      result: {
        snapshots: [],
        quality: "failed",
        costs: [],
        errorMessage: `No collector for ${run.monitor}.`,
      },
    };
  }
  const result = await collector({
    projectId: run.projectId,
    organizationId: project.organizationId,
    domain: project.domain,
    runId,
    startedAt: run.startedAt,
    profile,
    assets: await MonitoringRepository.getAssets(run.projectId),
    customer: systemCustomer(project.organizationId, run.projectId),
  });
  return { organizationId: project.organizationId, result };
}
