import { and, desc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { growthJobs } from "@/db/schema";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import {
  isWorkflowActive,
  readWorkflowStatus,
  startWorkflow,
  STUCK_RUN_AFTER_MS,
  terminateStuckWorkflow,
} from "@/server/lib/startWorkflow";

type GrowthJobBase = {
  projectId: string;
  organizationId: string;
  subjectId: string;
  customer: BillingCustomerContext;
};

/** Stories add kind-specific fields to their own member. */
export type GrowthJobParams = GrowthJobBase &
  (
    | { kind: "readinessAudit" }
    | { kind: "schemaCheck"; rootPageId: string }
    | { kind: "promptClassification" }
    | { kind: "brandAnalysis" }
    | { kind: "articleGeneration"; itemId: string }
    | { kind: "knowledgeIngest"; documentId: string }
    | { kind: "topicBuild"; buildId: string }
    | { kind: "growthAnalysis"; analysisId: string }
  );

/** Free maintenance jobs carry no billing customer. */
type FreeGrowthJobParams = Omit<GrowthJobBase, "customer"> &
  (
    | { kind: "sitemapSync" | "impactCapture" }
    | { kind: "actionRecheck"; actionId: string }
    | { kind: "citedPageCheck"; pageIds?: string[] }
  );

/** Everything a GrowthJobWorkflow instance can run. */
export type GrowthJobPayload = GrowthJobParams | FreeGrowthJobParams;

/** Story services call this after inserting their status row. The instance id is the subject id. */
export async function startGrowthJob(
  env: Pick<Env, "GROWTH_JOB_WORKFLOW">,
  params: GrowthJobPayload,
): Promise<void> {
  await db.insert(growthJobs).values({
    id: params.subjectId,
    projectId: params.projectId,
    kind: params.kind,
    createdAt: new Date().toISOString(),
  });
  // A caller may pass its whole request context as the customer; only the
  // billing fields can cross into the workflow, the rest does not serialize.
  const payload: GrowthJobPayload =
    "customer" in params
      ? {
          ...params,
          customer: {
            organizationId: params.customer.organizationId,
            userId: params.customer.userId,
            userEmail: params.customer.userEmail,
            projectId: params.customer.projectId,
          },
        }
      : params;
  try {
    await startWorkflow(
      env.GROWTH_JOB_WORKFLOW,
      { id: params.subjectId, params: payload },
      `growth job ${params.kind}`,
    );
  } catch (error) {
    await db
      .delete(growthJobs)
      .where(
        and(
          eq(growthJobs.id, params.subjectId),
          eq(growthJobs.projectId, params.projectId),
        ),
      );
    throw error;
  }
}

/** The workflow's last step: the instance no longer needs terminating on account deletion. */
export async function finishGrowthJob(
  projectId: string,
  id: string,
): Promise<null> {
  await db
    .delete(growthJobs)
    .where(and(eq(growthJobs.id, id), eq(growthJobs.projectId, projectId)));
  return null;
}

/** Newest live job of this kind started within the window, after clearing rows whose
 *  workflow stopped without finishing. Null when none blocks. retryAfter (ISO) is when the window stops counting it. */
export async function findLiveRecentGrowthJob(
  env: Pick<Env, "GROWTH_JOB_WORKFLOW">,
  projectId: string,
  kind: GrowthJobPayload["kind"],
  withinMs = 60 * 60_000,
): Promise<{ id: string; retryAfter: string } | null> {
  const since = new Date(Date.now() - withinMs).toISOString();
  const rows = await db
    .select({ id: growthJobs.id, createdAt: growthJobs.createdAt })
    .from(growthJobs)
    .where(
      and(
        eq(growthJobs.projectId, projectId),
        eq(growthJobs.kind, kind),
        gt(growthJobs.createdAt, since),
      ),
    )
    .orderBy(desc(growthJobs.createdAt));
  for (const row of rows) {
    if (await growthJobStopped(env, row.id, row.createdAt)) {
      await finishGrowthJob(projectId, row.id);
      console.warn(`[growth-job] ${kind} ${row.id} stopped; clearing`);
      continue;
    }
    return {
      id: row.id,
      retryAfter: new Date(Date.parse(row.createdAt) + withinMs).toISOString(),
    };
  }
  return null;
}

const STARTUP_GRACE_MS = 60_000;

/** True when the job's workflow stopped without settling its row; one older than `stuckAfterMs` (default STUCK_RUN_AFTER_MS) is terminated first. A failed lookup counts as running. Mirrors BrandAnalysisService.takeOverStaleRun. */
export async function growthJobStopped(
  env: Pick<Env, "GROWTH_JOB_WORKFLOW">,
  subjectId: string,
  createdAt: string,
  stuckAfterMs = STUCK_RUN_AFTER_MS,
): Promise<boolean> {
  const ageMs = Date.now() - Date.parse(createdAt);
  if (ageMs < STARTUP_GRACE_MS) return false;
  const status = await readWorkflowStatus(env.GROWTH_JOB_WORKFLOW, subjectId);
  if (status === null || (status !== "missing" && isWorkflowActive(status))) {
    if (ageMs < stuckAfterMs) return false;
    await terminateStuckWorkflow(env.GROWTH_JOB_WORKFLOW, subjectId);
  }
  return true;
}
