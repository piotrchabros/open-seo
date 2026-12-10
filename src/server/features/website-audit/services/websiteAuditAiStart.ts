import { uniqueBy } from "remeda";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { generateAiPrompts } from "@/server/features/ai-visibility/services/aiPromptSuggestions";
import { aiScope } from "@/server/features/ai-visibility/services/aiVisibilityConfiguration";
import { AiVisibilityError } from "@/server/features/ai-visibility/services/aiVisibilityErrors";
import { startRun } from "@/server/features/ai-visibility/services/aiVisibilityRuns";
import { saveTracker } from "@/server/features/ai-visibility/services/aiVisibilitySetup";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { applyContextUpdates } from "@/server/features/project-context/services/ProjectContextService";
import { WebsiteAuditRepository } from "@/server/features/website-audit/repositories/WebsiteAuditRepository";
import type { AiAuditPlan } from "@/server/features/website-audit/services/websiteAuditAiQuote";
import { describeError } from "@/server/lib/errors";
import { toolErrorMessage } from "@/server/mcp/tool-error-message";
import { normalizeAiSuggestion } from "@/shared/ai-prompt-suggestions";
import type { ContextAuthor } from "@/types/schemas/projectContext";
import type { WebsiteAuditAiStart } from "@/types/schemas/websiteAuditVisibility";

// Runs the AI visibility part a website audit priced: writes the prompts,
// saves them as a paused tracker and checks them once. Every spend goes
// through the services' own gates (research admission for the prompts, the
// run's credit check for the answers). Nothing here throws: a failure is
// reported in the result and the rest of the audit goes on.

// Competitors taken from the search results when the caller names none.
const SERP_COMPETITORS_SAVED = 3;

type Input = {
  plan: AiAuditPlan;
  projectId: string;
  websiteAuditId: string;
  market: { locationCode: number; languageCode: string };
  /** Competitor domains the caller named. */
  competitors: string[];
  /** The audit's search competitors; must never reject. */
  serpCompetitors: Promise<string[]>;
  author: ContextAuthor;
};

/** Answers are matched against the project's competitors, so a project with none gets some. */
async function ensureCompetitors(input: Input) {
  const serp = await input.serpCompetitors;
  const saved = await ProjectContextRepository.listCompetitors(input.projectId);
  if (saved.length > 0) return;
  const domains = input.competitors.length
    ? input.competitors
    : serp.slice(0, SERP_COMPETITORS_SAVED);
  if (domains.length === 0) return;
  await applyContextUpdates(
    input.projectId,
    [{ addCompetitors: domains.map((domain) => ({ domain })) }],
    input.author,
  );
}

/**
 * One more check of the project's own Prompt Tracking prompts. A check that
 * is already collecting answers is the audit's check: starting a second one
 * would be refused anyway.
 */
async function checkTrackedPrompts(
  input: Input,
  billing: BillingCustomerContext,
): Promise<WebsiteAuditAiStart> {
  const config = await AiVisibilityRepository.getConfiguration(input.projectId);
  if (!config)
    throw new Error(
      "The project's Prompt Tracking was removed after the estimate.",
    );
  let runId: string;
  try {
    runId = (await startRun(config, "manual", billing)).id;
  } catch (error) {
    if (!(error instanceof AiVisibilityError) || !error.runId) throw error;
    runId = error.runId;
  }
  await WebsiteAuditRepository.setAiRun(input.websiteAuditId, {
    aiRunId: runId,
    brandAnalysisPlanned: input.plan.brandAnalysis,
  });
  return {
    status: "started",
    note: "The project's saved Prompt Tracking prompts are checked once more.",
    trackerId: config.tracker.id,
    runId,
    engines: input.plan.engines,
    prompts: aiScope(config).prompts.map((prompt) => prompt.text),
    brandAnalysisPlanned: input.plan.brandAnalysis,
  };
}

export async function startAuditAiVisibility(
  input: Input,
  billing: BillingCustomerContext,
): Promise<WebsiteAuditAiStart> {
  const { plan, projectId } = input;
  const result: WebsiteAuditAiStart = {
    status: "failed",
    note: null,
    trackerId: null,
    runId: null,
    engines: plan.engines,
    prompts: [],
    brandAnalysisPlanned: false,
  };
  try {
    if (plan.existingTracker) return await checkTrackedPrompts(input, billing);
    // The estimate saw no tracker; one saved since is not the audit's to edit.
    if (await AiVisibilityRepository.getTracker(projectId))
      return {
        ...result,
        status: "skipped",
        note: "This project already tracks AI visibility; read Prompt Tracking.",
      };
    try {
      await ensureCompetitors(input);
    } catch (error) {
      // Prompts and answers still work without saved competitors.
      console.warn(
        `[website-audit] ${input.websiteAuditId} competitors: ${describeError(error)}`,
      );
    }

    const topics = await Promise.allSettled(
      plan.seeds.map((seed) =>
        generateAiPrompts(
          {
            projectId,
            topic: seed ?? undefined,
            excludePrompts: [],
            ...input.market,
          },
          billing,
          // The audit's own run checks AI Overviews.
          { checkOverviews: false },
        ),
      ),
    );
    const prompts = uniqueBy(
      topics.flatMap((topic) =>
        topic.status === "fulfilled"
          ? topic.value.prompts.map((text) => ({
              text,
              topic: topic.value.topic,
            }))
          : [],
      ),
      (prompt) => normalizeAiSuggestion(prompt.text),
    );
    if (prompts.length === 0) {
      const failed = topics.find((topic) => topic.status === "rejected");
      throw failed?.reason ?? new Error("No prompts were generated.");
    }
    result.prompts = prompts.map((prompt) => prompt.text);

    await saveTracker({ projectId, engines: plan.engines, prompts }, billing, {
      startPaused: true,
    });
    const config = await AiVisibilityRepository.getConfiguration(projectId);
    if (!config) throw new Error("The AI visibility tracker was not saved.");
    result.trackerId = config.tracker.id;

    const run = await startRun(config, "baseline", billing);
    await WebsiteAuditRepository.setAiRun(input.websiteAuditId, {
      aiRunId: run.id,
      brandAnalysisPlanned: plan.brandAnalysis,
    });
    return {
      ...result,
      status: "started",
      runId: run.id,
      brandAnalysisPlanned: plan.brandAnalysis,
    };
  } catch (error) {
    console.error(
      `[website-audit] ${input.websiteAuditId} AI visibility: ${describeError(error)}`,
    );
    return { ...result, note: toolErrorMessage(error) };
  }
}
