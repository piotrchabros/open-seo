import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { runReadinessAuditJob } from "@/server/features/readiness/services/readinessAuditJob";
import { runBrandAnalysisJob } from "@/server/features/brand-analysis/services/brandAnalysisJob";
import { runSchemaCheckJob } from "@/server/features/schema-markup/services/schemaCheckJob";
import { finishGrowthJob, type GrowthJobParams } from "./growthJobs";
import { pgStep } from "./pgStep";
import { yieldingStep } from "./yieldingStep";
import { runKnowledgeIngestJob } from "@/server/features/knowledge/services/knowledgeIngestJob";
import { runPromptClassification } from "@/server/features/prompt-intelligence/services/promptClassificationJob";

// One binding multiplexes the growth suite's jobs (readiness, schema, prompt
// classification, brand analysis, articles, knowledge ingest). Each story
// replaces its case with a handler that takes yieldingStep(engineStep) and runs
// every step through pgStep; paid steps use retries.limit 0 (see SINGLE_ATTEMPT
// in AiVisibilityWorkflow.ts), free steps may retry.
export class GrowthJobWorkflow extends WorkflowEntrypoint<
  Env,
  GrowthJobParams
> {
  async run(event: WorkflowEvent<GrowthJobParams>, engineStep: WorkflowStep) {
    try {
      return await this.runJob(event, engineStep);
    } finally {
      // The registry row lets account deletion find live instances.
      await pgStep(
        engineStep,
        "growth-job-finished",
        { retries: { limit: 2, delay: "10 seconds" }, timeout: "1 minute" },
        () => finishGrowthJob(event.payload.projectId, event.payload.subjectId),
      );
    }
  }

  private async runJob(
    event: WorkflowEvent<GrowthJobParams>,
    engineStep: WorkflowStep,
  ) {
    const payload = event.payload;
    switch (payload.kind) {
      case "readinessAudit":
        return runReadinessAuditJob(payload, yieldingStep(engineStep));
      case "schemaCheck":
        return runSchemaCheckJob(payload, yieldingStep(engineStep));
      case "articleGeneration":
        throw new NonRetryableError(
          `Growth job ${payload.kind} has no handler yet`,
        );
      case "brandAnalysis":
        return runBrandAnalysisJob(payload, yieldingStep(engineStep));
      case "knowledgeIngest":
        return runKnowledgeIngestJob(payload, yieldingStep(engineStep));
      case "promptClassification":
        return runPromptClassification(yieldingStep(engineStep), event.payload);
    }
  }
}
