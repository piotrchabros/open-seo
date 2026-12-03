import { listPromptLabels } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { RESEARCH_LIMIT } from "@/server/features/ai-visibility/services/aiPromptResearch";
import { AiVisibilityService } from "@/server/features/ai-visibility/services/AiVisibilityService";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";
import { SITE_MAX_PAGES } from "@/server/features/schema-markup/services/schemaCheckJob";
import {
  CHATGPT_LANGUAGE_CODE,
  CHATGPT_LOCATION_CODE,
} from "@/server/lib/dataforseo";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { runAiReadinessAuditTool } from "@/server/mcp/tools/ai-readiness-tools";
import {
  completeAiResearchSetupTool,
  researchAiVisibilityPromptsTool,
} from "@/server/mcp/tools/ai-visibility-tools";
import { createRecommendationFromGapTool } from "@/server/mcp/tools/brand-analysis-tools";
import {
  createActionTool,
  updateActionTool,
} from "@/server/mcp/tools/growth-action-tools";
import { runActionStepTool } from "@/server/mcp/tools/run-action-step-tool";
import {
  checkSchemaMarkupTool,
  dismissSchemaRecommendationTool,
  markSchemaDeployedTool,
} from "@/server/mcp/tools/schema-markup-tools";
import { estimateRenderingCredits } from "@/shared/audit-rendering";
import { creditsForProviderUsd } from "@/shared/billing";
import type { GrowthActionPatch } from "@/types/schemas/growthActions";
import type { SamToolApproval } from "@/types/schemas/samApprovals";
import { SCHEMA_OPEN_STAGES } from "@/types/schemas/schemaMarkup";
import {
  creditCost,
  FREE,
  parseInput,
  type ApprovalArgs,
} from "./samApprovalCosts";
import {
  describeAiCheck,
  describeAiSchedule,
  describeAiTracker,
  describeBrandAnalysis,
  describeGrowthAnalysis,
  describeSiteAudit,
  describeSourceMetrics,
} from "./samPaidApprovals";
import {
  describeRankCheck,
  describeRankKeywords,
  describeRankTracker,
} from "./samRankApprovals";

// A page check also reads the home page.
const PAGE_CHECK_RENDERS = 2;

/** Each page is held and charged by itself, at most at the high estimate. */
async function renderingCost(pages: number) {
  const hosted = await isHostedServerAuthMode();
  return {
    ...creditCost(pages * estimateRenderingCredits(1).high, hosted),
    costNote: "Only pages that need JavaScript rendering cost anything.",
  };
}

/** What one tool call waiting for the user's approval does and costs. */
export async function describeToolApproval(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  switch (args.toolName) {
    case "create_action":
      return describeCreateAction(args);
    case "update_action":
      return describeUpdateAction(args);
    case "run_action_step":
      return describeActionStep(args);
    case "run_growth_analysis":
      return describeGrowthAnalysis(args);
    case "run_site_audit":
      return describeSiteAudit(args);
    case "run_ai_visibility_check":
      return describeAiCheck(args);
    case "set_ai_visibility_schedule":
      return describeAiSchedule(args);
    case "save_ai_visibility_tracker":
      return describeAiTracker(args);
    case "complete_ai_research_setup":
      return describeResearchSetup(args);
    case "research_ai_visibility_prompts":
      return describePromptResearch(args);
    case "run_rank_tracker":
      return describeRankCheck(args);
    case "add_rank_tracking_keywords":
      return describeRankKeywords(args);
    case "create_rank_tracker":
      return describeRankTracker(args);
    case "run_brand_analysis":
      return describeBrandAnalysis(args);
    case "run_ai_readiness_audit":
      return describeReadinessAudit(args);
    case "check_schema_markup":
      return describeSchemaCheck(args);
    case "mark_schema_deployed":
      return describeSchemaDeployed(args);
    case "dismiss_schema_recommendation":
      return describeSchemaDismissed(args);
    case "load_source_domain_metrics":
      return describeSourceMetrics(args);
    case "create_recommendation_from_gap": {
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
  }
}

async function assigneeName(organizationId: string, userId: string) {
  const members = await GrowthActionService.listAssignableMembers({
    organizationId,
  });
  const member = members.find((row) => row.userId === userId);
  if (!member)
    throw new AppError(
      "VALIDATION_ERROR",
      "That person is not a member of this organization.",
    );
  return member.name;
}

async function targetLabels(
  projectId: string,
  targets: NonNullable<GrowthActionPatch["targets"]>,
): Promise<string[]> {
  const prompts = await listPromptLabels(
    projectId,
    targets.flatMap((t) => (t.kind === "prompt" ? t.promptId : [])),
  );
  const labels = targets.map((target) => {
    if (target.kind === "page") return target.url;
    if (target.kind === "keyword") return target.keyword;
    const prompt = prompts.find((row) => row.id === target.promptId);
    if (!prompt) throw new AppError("NOT_FOUND", "Prompt not found.");
    return prompt.text;
  });
  return [...new Set(labels)];
}

async function describeCreateAction(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(createActionTool, args);
  return {
    ...FREE,
    effect: `Adds the action "${input.title}" to Tasks.`,
    items: [
      ...(await targetLabels(args.projectId, input.targets ?? [])),
      ...(input.assigneeUserId
        ? [
            `Assigned to ${await assigneeName(args.organizationId, input.assigneeUserId)}`,
          ]
        : []),
      ...(input.dueDate ? [`Due ${input.dueDate}`] : []),
    ],
  };
}

const FIELD_LABELS: Record<string, string> = {
  assigneeUserId: "assignee",
  dueDate: "due date",
  draftMarkdown: "message draft",
};

async function describeUpdateAction(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { actionId, actionIds, status, patch } = parseInput(
    updateActionTool,
    args,
  );
  if ((actionId === undefined) === (actionIds === undefined))
    throw new AppError(
      "VALIDATION_ERROR",
      "Provide exactly one of actionId or actionIds.",
    );
  if (!status && !patch)
    throw new AppError("VALIDATION_ERROR", "Provide status, patch or both.");
  const ids = new Set(actionIds ?? [actionId]);
  const { targets, ...fields } = patch ?? {};
  if (targets && ids.size !== 1)
    throw new AppError(
      "VALIDATION_ERROR",
      "Targets can be added to one action at a time.",
    );
  const actions = (
    await GrowthActionRepository.listActions(args.projectId)
  ).filter((action) => ids.has(action.id));
  if (actions.length === 0)
    throw new AppError("NOT_FOUND", "Action not found.");

  const newTargets = await targetLabels(args.projectId, targets ?? []);
  const hasTargets =
    targets !== undefined &&
    (await GrowthActionRepository.listTargets(args.projectId, actions[0].id))
      .length > 0;
  const changes = Object.entries(fields).map(([field, value]) => ({
    label: FIELD_LABELS[field] ?? field,
    value,
  }));
  const assignee = patch?.assigneeUserId
    ? await assigneeName(args.organizationId, patch.assigneeUserId)
    : null;
  // Keeping a proposed action or pausing a started one leaves its source alone.
  const updatesSource =
    status === "done" ||
    status === "dismissed" ||
    (status === "open" &&
      actions.some((action) =>
        ["done", "measured", "dismissed"].includes(action.status),
      ));
  const what = [
    ...(status ? [`status to ${status.replace("_", " ")}`] : []),
    ...changes.map((change) => change.label),
    ...(targets ? ["targets"] : []),
  ].join(", ");
  return {
    ...FREE,
    effect: `Changes ${actions.length === 1 ? "1 action" : `${actions.length} actions`}: ${what}.${updatesSource ? " The content or schema recommendation behind it is updated too." : ""}`,
    items: [
      ...actions.map((action) => action.title),
      ...changes.map(
        ({ label, value }) =>
          `New ${label}: ${label === "assignee" ? (assignee ?? "none") : (value ?? "none")}`,
      ),
      ...newTargets.map((label) => `New target: ${label}`),
    ],
    blocked: hasTargets ? "This action already has targets." : null,
  };
}

async function describeActionStep(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, actionId, step } = parseInput(runActionStepTool, args);
  const { title, nextStep } = await GrowthActionService.getAction({
    projectId,
    actionId,
  });
  if (nextStep?.step !== step)
    return {
      ...FREE,
      effect: `Runs a step of "${title}".`,
      blocked: `This is not the next step of the action. ${nextStep?.effect ?? "It has no next step."}`,
    };
  const { effect, details } = nextStep;
  if (details?.kind === "schema")
    return {
      ...FREE,
      ...(await renderingCost(PAGE_CHECK_RENDERS)),
      effect,
      items: details.url ? [details.url] : [],
    };
  return {
    ...FREE,
    effect,
    items:
      details?.kind === "technical" || details?.kind === "indexing"
        ? details.urls
        : [],
  };
}

async function describeResearchSetup(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId } = parseInput(completeAiResearchSetupTool, args);
  const { status } = await AiVisibilityService.getResearchSetup({ projectId });
  // Only these two start paid work; the tool returns any other as it is.
  if (status !== "none" && status !== "failed")
    return {
      ...FREE,
      effect: "Reads the AI research setup. No new research is started.",
    };
  return {
    ...FREE,
    effect:
      "Researches the website, then turns on weekly AI visibility checks.",
    costUsd: null,
    costNote:
      "Billed as used: the research now, then every weekly check until you pause tracking.",
  };
}

async function describePromptResearch(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { keyword } = parseInput(researchAiVisibilityPromptsTool, args);
  const costUsd = dataforseoPricing.aiSearch.mentionsSearch({
    target: { keyword },
    platform: "chat_gpt",
    locationCode: CHATGPT_LOCATION_CODE,
    languageCode: CHATGPT_LANGUAGE_CODE,
    limit: RESEARCH_LIMIT,
  });
  return {
    ...FREE,
    effect: `Finds questions people ask about "${keyword}".`,
    costUsd,
    costCredits: (await isHostedServerAuthMode())
      ? creditsForProviderUsd(costUsd)
      : null,
    costNote:
      "Plus one model call that checks relevance, billed as used. Repeating a search within 24 hours is free.",
  };
}

async function describeReadinessAudit(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const urls = [...new Set(parseInput(runAiReadinessAuditTool, args).urls)];
  const { costNote, ...cost } = await renderingCost(urls.length);
  return {
    ...FREE,
    ...cost,
    effect: `Checks ${urls.length === 1 ? "1 page" : `${urls.length} pages`} for AI readiness.`,
    items: urls,
    costNote:
      cost.costCredits === null
        ? costNote
        : `${costNote} Uses ${urls.length} of this month's URL checks.`,
  };
}

async function describeSchemaCheck(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { mode, url } = parseInput(checkSchemaMarkupTool, args);
  const site = mode === "site";
  const { costNote, ...cost } = await renderingCost(
    site ? SITE_MAX_PAGES : PAGE_CHECK_RENDERS,
  );
  return {
    ...FREE,
    ...cost,
    effect: site
      ? `Checks the schema markup of up to ${SITE_MAX_PAGES} pages of this site.`
      : "Checks the schema markup of this page.",
    items: [url],
    costNote:
      site && cost.costCredits !== null
        ? `${costNote} Uses up to ${SITE_MAX_PAGES} of this month's schema page checks.`
        : costNote,
  };
}

async function getSchemaRecommendation(
  projectId: string,
  recommendationId: string,
) {
  const rec = await SchemaMarkupRepository.getRecommendation(
    projectId,
    recommendationId,
  );
  if (!rec)
    throw new AppError(
      "NOT_FOUND",
      "Schema recommendation not found in this project.",
    );
  return rec;
}

async function describeSchemaDeployed(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, recommendationId } = parseInput(
    markSchemaDeployedTool,
    args,
  );
  const rec = await getSchemaRecommendation(projectId, recommendationId);
  return {
    ...FREE,
    ...(await renderingCost(PAGE_CHECK_RENDERS)),
    effect: `Marks the ${rec.schemaType} markup as deployed and checks the page again.`,
    items: [rec.pageUrl ?? rec.sourceRootUrl],
    blocked:
      rec.stage === "deploy"
        ? null
        : "Only a recommendation in the deploy stage can be marked deployed.",
  };
}

async function describeSchemaDismissed(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { projectId, recommendationId } = parseInput(
    dismissSchemaRecommendationTool,
    args,
  );
  const rec = await getSchemaRecommendation(projectId, recommendationId);
  return {
    ...FREE,
    effect: `Dismisses the ${rec.schemaType} recommendation and its action.`,
    items: [rec.pageUrl ?? rec.sourceRootUrl],
    blocked: SCHEMA_OPEN_STAGES.some((stage) => stage === rec.stage)
      ? null
      : "Only an open recommendation can be dismissed.",
  };
}
