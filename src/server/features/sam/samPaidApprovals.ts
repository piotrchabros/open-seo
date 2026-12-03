import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { listPromptLabels } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { AiVisibilityService } from "@/server/features/ai-visibility/services/AiVisibilityService";
import { AUDIT_LIMITS } from "@/server/features/audit/services/audit-capacity";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { TopicTitleService } from "@/server/features/content-plan/services/topicTitles";
import { GrowthAnalysisService } from "@/server/features/growth-analysis/services/GrowthAnalysisService";
import {
  auditRenderingUnavailableMessage,
  isAuditRenderingAllowed,
} from "@/server/lib/audit/rendering-policy";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  runAiVisibilityCheckTool,
  saveAiVisibilityTrackerTool,
  setAiVisibilityScheduleTool,
} from "@/server/mcp/tools/ai-visibility-tools";
import {
  createRecommendationFromGapTool,
  runBrandAnalysisTool,
} from "@/server/mcp/tools/brand-analysis-tools";
import { runGrowthAnalysisTool } from "@/server/mcp/tools/growth-analysis-tools";
import { loadSourceDomainMetricsTool } from "@/server/mcp/tools/load-source-domain-metrics";
import { runSiteAuditTool } from "@/server/mcp/tools/site-audit-tools";
import { suggestArticleTitlesTool } from "@/server/mcp/tools/topic-title-tools";
import { AI_ENGINE_LABELS, type AiCostEstimate } from "@/shared/ai-visibility";
import { DEFAULT_AUDIT_PAGES } from "@/shared/audit-limits";
import {
  estimateRenderingCredits,
  renderingHoldCredits,
} from "@/shared/audit-rendering";
import { creditsForProviderUsd } from "@/shared/billing";
import type { SamToolApproval } from "@/types/schemas/samApprovals";
import {
  type ApprovalArgs,
  FREE,
  ESTIMATE_CHANGED,
  parseInput,
  micros,
  formatUsd,
  price,
  customerCost,
  creditCost,
  capNote,
  joinNotes,
} from "./samApprovalCosts";

const assessmentNote = (estimate: AiCostEstimate, hosted: boolean) =>
  estimate.assessmentCostUsd > 0 &&
  `Sentiment analysis adds about ${price(estimate.assessmentCostUsd, hosted)} per check, billed as used.`;

const repeatNote = (estimate: AiCostEstimate, hosted: boolean) =>
  `Each ${estimate.scheduleInterval} check costs up to ${price(estimate.costUsd, hosted)}, about ${price(estimate.monthlyCostUsd, hosted)} a month, until you pause tracking.`;

export async function describeGrowthAnalysis(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { maxCostUsd, resumeAnalysisId } = parseInput(
    runGrowthAnalysisTool,
    args,
  );
  if (maxCostUsd === undefined)
    return {
      ...FREE,
      effect: "Estimates the cost of a growth analysis. Nothing is started.",
    };
  const [estimate, resumed, hosted] = await Promise.all([
    GrowthAnalysisService.estimate(args.projectId),
    resumeAnalysisId
      ? GrowthAnalysisService.get(args.projectId, resumeAnalysisId)
      : null,
    isHostedServerAuthMode(),
  ]);
  const overCap = micros(estimate.costUsd) > micros(maxCostUsd);
  const cap = hosted
    ? `${creditsForProviderUsd(maxCostUsd).toLocaleString("en-US")} credits`
    : formatUsd(maxCostUsd);
  return {
    ...FREE,
    effect: resumed
      ? `Continues the interrupted growth analysis from ${resumed.analysis.createdAt.slice(0, 10)}.`
      : "Analyzes the data this project already has and proposes actions.",
    costUsd: estimate.costUsd,
    costCredits: estimate.costCredits,
    costNote:
      micros(maxCostUsd) > micros(estimate.costUsd) ? capNote(cap) : null,
    blocked: estimate.activeAnalysisId
      ? "A growth analysis is already running."
      : resumed && resumed.analysis.status !== "interrupted"
        ? "Only an interrupted analysis can be resumed."
        : overCap
          ? ESTIMATE_CHANGED
          : null,
  };
}

export async function describeSiteAudit(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(runSiteAuditTool, args);
  const { organizationId, userId, userEmail, projectId } = args;
  const tier = await AuditService.resolveAuditLimitTier({
    organizationId,
    userId,
    userEmail,
    projectId,
  });
  const hosted = await isHostedServerAuthMode();
  // As run_site_audit does: a larger budget runs at the plan's limit.
  const pages = Math.min(
    input.maxPages ?? DEFAULT_AUDIT_PAGES,
    AUDIT_LIMITS[tier].maxPagesPerAudit,
  );
  // Only a hosted audit stops at its hold.
  const rendering = !input.renderJavaScript
    ? 0
    : hosted
      ? renderingHoldCredits(pages)
      : estimateRenderingCredits(pages).high;
  // Up to 10 pages, each on mobile and desktop.
  const lighthouse = input.runLighthouse
    ? 20 *
      creditsForProviderUsd(
        dataforseoPricing.lighthouse.live({
          url: input.url,
          strategy: "mobile",
        }),
      )
    : 0;
  return {
    ...FREE,
    ...creditCost(rendering + lighthouse, hosted),
    effect: `Crawls up to ${pages.toLocaleString("en-US")} pages of ${input.url}${input.renderJavaScript ? " in a browser" : ""} and checks them for SEO issues${input.runLighthouse ? ", with Lighthouse on up to 10 pages" : ""}.`,
    items: (input.excludePaths ?? []).map((path) => `Leaves out ${path}`),
    costNote:
      input.renderJavaScript && !hosted
        ? "Browser rendering is billed by your own rendering provider."
        : null,
    blocked:
      input.renderJavaScript && !(await isAuditRenderingAllowed())
        ? await auditRenderingUnavailableMessage()
        : null,
  };
}

export async function describeAiCheck(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId } = args;
  const { promptIds, maxCostUsd } = parseInput(runAiVisibilityCheckTool, args);
  const [estimate, prompts, hosted] = await Promise.all([
    AiVisibilityService.estimateCost({ projectId, promptIds }),
    listPromptLabels(projectId, promptIds ?? []),
    isHostedServerAuthMode(),
  ]);
  const { runNowCostUsd, runNowCostCredits } = estimate;
  return {
    ...FREE,
    ...customerCost(runNowCostUsd, runNowCostCredits, hosted),
    effect: `Collects ${estimate.observations} AI answers now: ${estimate.promptCount} prompts on ${estimate.engineCount} engines.`,
    items: prompts.map((prompt) => prompt.text),
    costNote: joinNotes(
      assessmentNote(estimate, hosted),
      micros(maxCostUsd) > micros(runNowCostUsd) &&
        capNote(price(maxCostUsd, hosted)),
    ),
    blocked:
      estimate.observations === 0
        ? "Add or unpause prompts before starting a check."
        : micros(runNowCostUsd) > micros(maxCostUsd)
          ? ESTIMATE_CHANGED
          : null,
  };
}

export async function describeAiSchedule(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId } = args;
  const input = parseInput(setAiVisibilityScheduleTool, args);
  if (!input.enabled)
    return { ...FREE, effect: "Pauses scheduled AI visibility checks." };
  const [estimate, lastRun, hosted] = await Promise.all([
    AiVisibilityService.estimateCost({
      projectId,
      scheduleInterval: input.scheduleInterval,
    }),
    AiVisibilityRepository.getLatestScheduledRun(projectId),
    isHostedServerAuthMode(),
  ]);
  // The first enable also collects a baseline, at the live price.
  return {
    ...FREE,
    ...(lastRun
      ? customerCost(estimate.costUsd, estimate.costCredits, hosted)
      : customerCost(
          estimate.runNowCostUsd,
          estimate.runNowCostCredits,
          hosted,
        )),
    effect: `Turns on ${estimate.scheduleInterval} AI visibility checks of ${estimate.promptCount} prompts on ${estimate.engineCount} engines${lastRun ? "" : " and runs the first check now"}.`,
    costNote: joinNotes(
      !lastRun && "The figure is for the first check.",
      repeatNote(estimate, hosted),
      assessmentNote(estimate, hosted),
    ),
    blocked:
      estimate.observations === 0
        ? "Add active prompts before enabling scheduled tracking."
        : null,
  };
}

export async function describeAiTracker(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, ...patch } = parseInput(saveAiVisibilityTrackerTool, args);
  const prompts = patch.prompts ?? [];
  const [estimate, current, archived, hosted] = await Promise.all([
    AiVisibilityService.estimateCost({ projectId, patch }),
    AiVisibilityRepository.getConfiguration(projectId),
    listPromptLabels(projectId, patch.archivePromptIds ?? []),
    isHostedServerAuthMode(),
  ]);
  const settings = [
    patch.engines &&
      `Engines: ${patch.engines.map((engine) => AI_ENGINE_LABELS[engine]).join(", ")}`,
    patch.locationCode && `Country: location ${patch.locationCode}`,
    patch.languageCode && `Language: ${patch.languageCode}`,
    patch.trackAds !== undefined &&
      `Record ads: ${patch.trackAds ? "on" : "off"}`,
    patch.assessMentions !== undefined &&
      `Sentiment analysis: ${patch.assessMentions ? "on" : "off"}`,
  ].filter((line) => typeof line === "string");
  // A new tracker starts on; saving leaves an existing one on or paused.
  const repeats =
    (current?.tracker.enabled ?? true) && estimate.observations > 0;
  const rating = prompts.length > 0 && "Rating new prompts is billed as used.";
  return {
    ...FREE,
    ...(repeats
      ? customerCost(estimate.costUsd, estimate.costCredits, hosted)
      : { costUsd: rating ? null : 0 }),
    effect: `${current ? "Changes" : "Sets up"} AI visibility tracking: ${estimate.promptCount} active prompts on ${estimate.engineCount} engines${repeats ? `, checked on a ${estimate.scheduleInterval} schedule` : ""}.`,
    items: [
      ...settings,
      ...prompts.map((prompt) =>
        prompt.paused ? `Paused: ${prompt.text}` : prompt.text,
      ),
      ...archived.map((prompt) => `Archives: ${prompt.text}`),
    ],
    costNote: joinNotes(
      repeats
        ? `Saving starts no check. ${repeatNote(estimate, hosted)}`
        : "No scheduled checks run while tracking is paused or has no active prompts.",
      repeats && assessmentNote(estimate, hosted),
      rating,
    ),
  };
}

export async function describeSourceMetrics(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { maxCostUsd, ...scope } = parseInput(
    loadSourceDomainMetricsTool,
    args,
  );
  if (maxCostUsd === undefined)
    return {
      ...FREE,
      effect: "Estimates the cost of loading Visits & DR. Nothing is loaded.",
    };
  const [estimate, hosted] = await Promise.all([
    AiVisibilityService.estimateSourceMetrics({ ...scope, limit: 1000 }),
    isHostedServerAuthMode(),
  ]);
  const { costUsd, costCredits } = estimate;
  return {
    ...FREE,
    ...customerCost(costUsd, costCredits, hosted),
    effect: `Loads Visits & DR for ${estimate.uncachedDomainCount} of ${estimate.domainCount} cited domains.`,
    costNote:
      micros(maxCostUsd) > micros(costUsd)
        ? capNote(price(maxCostUsd, hosted))
        : null,
    blocked: !estimate.available
      ? "DataForSEO is not configured, so Visits & DR cannot be loaded."
      : micros(costUsd) > micros(maxCostUsd)
        ? ESTIMATE_CHANGED
        : null,
  };
}

export async function describeBrandAnalysis(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, from, to } = parseInput(runBrandAnalysisTool, args);
  const estimate = await BrandAnalysisService.estimate({ projectId, from, to });
  // The estimate is typical usage, not an upper bound, so it is no figure.
  return {
    ...FREE,
    effect: `Analyzes ${estimate.answers} tracked AI answers from ${estimate.from} to ${estimate.to}.`,
    costUsd: null,
    costNote:
      estimate.estimatedCredits === null
        ? "Model calls are billed as used."
        : `About ${estimate.estimatedCredits.toLocaleString("en-US")} credits, billed as used. Uses 1 of this month's brand analyses.`,
    blocked:
      estimate.answers === 0 ? "No tracked AI answers in this period." : null,
  };
}

export async function describeTitlePolish(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, topicId, polish } = parseInput(
    suggestArticleTitlesTool,
    args,
  );
  if (!polish)
    return {
      ...FREE,
      effect:
        "Suggests article titles from the topic's keywords. Nothing is paid.",
    };
  const [{ titles, polishEstimateUsd }, hosted] = await Promise.all([
    TopicTitleService.getTopicTitles({ projectId, topicId }),
    isHostedServerAuthMode(),
  ]);
  return {
    ...FREE,
    effect: "Rewrites the topic's title suggestions with a language model.",
    items: titles.map((t) => t.title),
    costUsd: polishEstimateUsd ?? 0,
    costCredits:
      hosted && polishEstimateUsd !== null
        ? creditsForProviderUsd(polishEstimateUsd)
        : null,
    costNote:
      "An upper bound, billed as used. A title that loses its keyword keeps the rule title.",
    blocked:
      titles.length === 0
        ? "This topic has no keywords to suggest titles from."
        : polishEstimateUsd === null
          ? "No language model is set up to polish titles."
          : null,
  };
}

export async function describeGapRecommendation(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, topicId } = parseInput(
    createRecommendationFromGapTool,
    args,
  );
  const { prompt } = await BrandAnalysisService.getGapPrompt({
    projectId,
    topicId,
  });
  return {
    ...FREE,
    effect: `Adds an article recommendation for "${prompt}", which appears in Actions.`,
  };
}
