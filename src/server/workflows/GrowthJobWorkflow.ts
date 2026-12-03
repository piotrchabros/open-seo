import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { runReadinessAuditJob } from "@/server/features/readiness/services/readinessAuditJob";
import { runArticleGenerationJob } from "@/server/features/content/services/articleGenerationJob";
import { runBrandAnalysisJob } from "@/server/features/brand-analysis/services/brandAnalysisJob";
import { runTopicBuildJob } from "@/server/features/content-plan/services/topicBuildJob";
import { runGrowthAnalysisJob } from "@/server/features/growth-analysis/services/growthAnalysisJob";
import { runCitedPageCheckJob } from "@/server/features/growth-actions/services/citedPageCheckJob";
import { runActionRecheckJob } from "@/server/features/growth-actions/services/actionRecheckJob";
import { runImpactCaptureJob } from "@/server/features/growth-actions/services/impactCaptureJob";
import { runSchemaCheckJob } from "@/server/features/schema-markup/services/schemaCheckJob";
import { finishGrowthJob, type GrowthJobPayload } from "./growthJobs";
import { pgStep } from "./pgStep";
import { yieldingStep } from "./yieldingStep";
import { runKnowledgeIngestJob } from "@/server/features/knowledge/services/knowledgeIngestJob";
import { runPromptClassification } from "@/server/features/prompt-intelligence/services/promptClassificationJob";
import { runSitemapSyncJob } from "@/server/features/traffic/services/sitemapSyncJob";

// One binding multiplexes the growth suite's jobs (readiness, schema, prompt
// classification, brand analysis, articles, knowledge ingest, topic builds,
// growth analyses).
// Each story replaces its case with a handler that takes yieldingStep(engineStep)
// and runs every step through pgStep; paid steps use retries.limit 0 (see SINGLE_ATTEMPT
// in stepConfigs.ts), free steps may retry.
// The daily sitemap sync (traffic), and the impact capture, technical re-check
// and cited page check (growth actions) also run here, without a billing
// customer.
export class GrowthJobWorkflow extends WorkflowEntrypoint<
  Env,
  GrowthJobPayload
> {
  async run(event: WorkflowEvent<GrowthJobPayload>, engineStep: WorkflowStep) {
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
    event: WorkflowEvent<GrowthJobPayload>,
    engineStep: WorkflowStep,
  ) {
    const payload = event.payload;
    switch (payload.kind) {
      case "readinessAudit":
        return runReadinessAuditJob(payload, yieldingStep(engineStep));
      case "schemaCheck":
        return runSchemaCheckJob(payload, yieldingStep(engineStep));
      case "articleGeneration":
        return runArticleGenerationJob(payload, yieldingStep(engineStep));
      case "brandAnalysis":
        return runBrandAnalysisJob(payload, yieldingStep(engineStep));
      case "knowledgeIngest":
        return runKnowledgeIngestJob(payload, yieldingStep(engineStep));
      case "promptClassification":
        return runPromptClassification(yieldingStep(engineStep), payload);
      case "topicBuild":
        return runTopicBuildJob(payload, yieldingStep(engineStep));
      case "growthAnalysis":
        return runGrowthAnalysisJob(payload, yieldingStep(engineStep));
      case "sitemapSync":
        return runSitemapSyncJob(payload, yieldingStep(engineStep));
      case "impactCapture":
        return runImpactCaptureJob(payload, yieldingStep(engineStep));
      case "actionRecheck":
        return runActionRecheckJob(payload, yieldingStep(engineStep));
      case "citedPageCheck":
        return runCitedPageCheckJob(payload, yieldingStep(engineStep));
    }
  }
}
