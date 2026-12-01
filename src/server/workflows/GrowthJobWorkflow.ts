import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { GrowthJobParams } from "./growthJobs";

// One binding multiplexes the growth suite's jobs (readiness, schema, prompt
// classification, brand analysis, articles, knowledge ingest). Each story
// replaces its case with a handler that takes yieldingStep(engineStep) and runs
// every step through pgStep; paid steps use retries.limit 0 (see SINGLE_ATTEMPT
// in AiVisibilityWorkflow.ts), free steps may retry.
export class GrowthJobWorkflow extends WorkflowEntrypoint<
  Env,
  GrowthJobParams
> {
  async run(event: WorkflowEvent<GrowthJobParams>, _engineStep: WorkflowStep) {
    const { kind } = event.payload;
    switch (kind) {
      case "readinessAudit":
      case "schemaCheck":
      case "promptClassification":
      case "brandAnalysis":
      case "articleGeneration":
      case "knowledgeIngest":
        throw new NonRetryableError(`Growth job ${kind} has no handler yet`);
    }
  }
}
