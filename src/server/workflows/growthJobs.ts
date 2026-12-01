import type { BillingCustomerContext } from "@/server/billing/subscription";
import { startWorkflow } from "@/server/lib/startWorkflow";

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
    | { kind: "articleGeneration" }
    | { kind: "knowledgeIngest" }
  );

/** @public Story services call this after inserting their status row. The instance id is the subject id. */
export async function startGrowthJob(
  env: Pick<Env, "GROWTH_JOB_WORKFLOW">,
  params: GrowthJobParams,
): Promise<void> {
  await startWorkflow(
    env.GROWTH_JOB_WORKFLOW,
    { id: params.subjectId, params },
    `growth job ${params.kind}`,
  );
}
