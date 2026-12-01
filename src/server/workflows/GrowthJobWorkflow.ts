import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { runReadinessAuditJob } from "@/server/features/readiness/services/readinessAuditJob";
import type { GrowthJobParams } from "./growthJobs";
import { yieldingStep } from "./yieldingStep";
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
    const { kind } = event.payload;
    switch (kind) {
      case "readinessAudit":
        return runReadinessAuditJob(event.payload, yieldingStep(engineStep));
      case "schemaCheck":
      case "brandAnalysis":
      case "articleGeneration":
      case "knowledgeIngest":
        throw new NonRetryableError(`Growth job ${kind} has no handler yet`);
      case "promptClassification":
        return runPromptClassification(yieldingStep(engineStep), event.payload);
    }
  }
}
