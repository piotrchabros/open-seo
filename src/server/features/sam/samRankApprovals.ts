import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { RankTrackingService } from "@/server/features/rank-tracking/services/RankTrackingService";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { addRankTrackingKeywordsTool } from "@/server/mcp/tools/add-rank-tracking-keywords";
import { createRankTrackerTool } from "@/server/mcp/tools/create-rank-tracker";
import { runRankTrackerTool } from "@/server/mcp/tools/run-rank-tracker";
import {
  autumnSeoDataCreditsToUsd,
  SEO_DATA_COST_MARKUP,
} from "@/shared/billing";
import { resolveMarket } from "@/shared/keyword-locations";
import {
  bareDomain,
  estimateScheduledRankCheckCredits,
  isScheduledRankTrackingInterval,
} from "@/shared/rank-tracking";
import type { SamToolApproval } from "@/types/schemas/samApprovals";
import {
  type ApprovalArgs,
  FREE,
  ESTIMATE_CHANGED,
  parseInput,
  price,
  customerCost,
  capNote,
  joinNotes,
} from "./samApprovalCosts";

/** Rank estimates include the markup in dollars on every deployment. */
const rankCost = (
  estimate: { costUsd: number; costCredits: number },
  hosted: boolean,
) => customerCost(estimate.costUsd, estimate.costCredits, hosted);

const rankRepeatNote = (
  estimate: ReturnType<typeof estimateScheduledRankCheckCredits>,
  hosted: boolean,
) =>
  `That is for each ${estimate.scheduleInterval} check, including retries: about ${price(hosted ? autumnSeoDataCreditsToUsd(estimate.monthlyCostCredits) : estimate.monthlyCostUsd / SEO_DATA_COST_MARKUP, hosted)} a month.`;

export async function describeRankCheck(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const { trackerId, maxCostCredits } = parseInput(runRankTrackerTool, args);
  const [estimate, config, hosted] = await Promise.all([
    RankTrackingService.estimateCost(
      trackerId,
      args.projectId,
      args.organizationId,
    ),
    RankTrackingRepository.getConfigById({
      configId: trackerId,
      projectId: args.projectId,
    }),
    isHostedServerAuthMode(),
  ]);
  return {
    ...FREE,
    ...rankCost(estimate, hosted),
    effect: `Checks Google positions of ${config?.domain} now: ${estimate.keywordCount} keywords, ${estimate.totalChecks} checks.`,
    costNote:
      hosted && maxCostCredits > estimate.costCredits
        ? capNote(`${maxCostCredits.toLocaleString("en-US")} credits`)
        : null,
    blocked:
      estimate.keywordCount === 0
        ? "Add keywords to this tracker first."
        : estimate.costCredits > maxCostCredits
          ? ESTIMATE_CHANGED
          : null,
  };
}

export async function describeRankKeywords(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(addRankTrackingKeywordsTool, args);
  const cap = input.maxEstimatedScheduledCheckCredits;
  const [estimate, config, hosted] = await Promise.all([
    RankTrackingService.estimateCost(
      input.trackerId,
      args.projectId,
      args.organizationId,
      input.keywords,
    ),
    RankTrackingRepository.getConfigById({
      configId: input.trackerId,
      projectId: args.projectId,
    }),
    isHostedServerAuthMode(),
  ]);
  const scheduled = estimate.scheduledEstimate;
  return {
    ...FREE,
    ...(scheduled ? rankCost(scheduled, hosted) : { costUsd: null }),
    effect: `Adds up to ${estimate.additionalKeywordCount} keywords to the rank tracker of ${config?.domain}.`,
    items: input.keywords,
    costNote: joinNotes(
      scheduled
        ? rankRepeatNote(scheduled, hosted)
        : "No check runs until you start one.",
      scheduled !== undefined &&
        hosted &&
        cap !== undefined &&
        cap > scheduled.costCredits &&
        `Up to ${cap.toLocaleString("en-US")} credits per check: nothing is added if the cost rises above that.`,
      "Search volume, difficulty and CPC for all the tracker's keywords are fetched now and billed as used.",
    ),
    blocked: !scheduled
      ? null
      : cap === undefined
        ? "This request sets no cost limit, which a scheduled tracker needs. Decline it and ask for one with a limit."
        : scheduled.costCredits > cap
          ? ESTIMATE_CHANGED
          : null,
  };
}

export async function describeRankTracker(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(createRankTrackerTool, args);
  const project = await ProjectRepository.getProjectForOrganization(
    args.projectId,
    args.organizationId,
  );
  if (!project) throw new AppError("NOT_FOUND", "Project not found.");
  const domain = bareDomain(input.domain ?? project.domain ?? "");
  if (!domain)
    throw new AppError(
      "VALIDATION_ERROR",
      "Provide a domain or set the project's domain first",
    );
  const market = resolveMarket(input, project);
  const existing = await RankTrackingRepository.getConfigByProjectDomainMarket(
    args.projectId,
    domain,
    market.locationCode,
    market.languageCode,
    input.locationName ?? null,
  );
  const hosted = await isHostedServerAuthMode();
  const interval = input.scheduleInterval ?? "manual";
  // An archived match comes back with its keywords, under the new settings.
  const keywords = existing
    ? await RankTrackingRepository.getKeywordsForConfig(existing.id)
    : [];
  const scheduled =
    isScheduledRankTrackingInterval(interval) && keywords.length > 0
      ? estimateScheduledRankCheckCredits(
          keywords.map((row) => row.keyword),
          input.devices ?? "mobile",
          input.serpDepth ?? 40,
          interval,
        )
      : null;
  return {
    ...FREE,
    ...(scheduled && rankCost(scheduled, hosted)),
    effect: `${existing && !existing.isActive ? "Restores the archived" : "Creates a"} ${interval} rank tracker for ${domain}${input.locationName ? ` in ${input.locationName}` : ""}.`,
    items: keywords.map((row) => row.keyword),
    costNote: scheduled
      ? `Nothing runs now. ${rankRepeatNote(scheduled, hosted)}`
      : interval === "manual"
        ? null
        : `Nothing now. Each ${interval} check is billed once the tracker has keywords.`,
    blocked: existing?.isActive
      ? "This domain is already tracked in this market."
      : null,
  };
}
