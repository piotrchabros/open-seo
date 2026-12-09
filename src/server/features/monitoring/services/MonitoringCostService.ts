import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { estimateCost as estimateAiCost } from "@/server/features/ai-visibility/services/aiVisibilityCost";
import {
  BACKLINKS_ROW_USD,
  BACKLINKS_TASK_USD,
  LIGHTHOUSE_LIVE_USD,
} from "@/server/lib/dataforseo/pricing";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { creditsPerRun, runsPerMonth } from "@/shared/monitoring/cost";
import {
  backlinksMonthlyUsd,
  monitorCost,
  performanceMonthlyUsd,
  totalMonthlyCredits,
  type MonitorCost,
} from "@/shared/monitoring/cost";
import {
  estimateScheduledRankCheckCredits,
  scheduledChecksPerMonth,
} from "@/shared/rank-tracking";
import type {
  CostDraft,
  MonitorFrequency,
  MonitorType,
} from "@/types/schemas/monitoring";
import { PAID_MONITORS } from "@/types/schemas/monitoring";
import {
  MARKED_DOMAIN_LINKS,
  MAX_MARKED_DOMAINS,
} from "../collectors/backlinks";
import { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";

// Monthly credits the paid monitors add, shown before anything is saved
// (FR-090). Only extra spend counts: checks the trackers already run on their
// own schedule are not charged again.

/** Planning figure before a project's first backlink run. */
const DEFAULT_REFERRING_DOMAINS = 500;
/** Links kept per referring domain, and the per-run cap (R4). */
const LINKS_PER_DOMAIN = 20;
const MAX_LINK_ROWS = 20_000;
const PAGE_ROWS = 1000;
/** Lighthouse runs on at most this many priority pages. */
export const MAX_PERFORMANCE_PAGES = 10;

type RankInterval = "daily" | "weekly" | "monthly" | "manual";

const checksPerMonth = (interval: RankInterval) =>
  interval === "manual" ? 0 : scheduledChecksPerMonth(interval);

const faster = (target: MonitorFrequency, current: RankInterval) =>
  checksPerMonth(target) > checksPerMonth(current);

async function rankingsCost(
  projectId: string,
  frequency: MonitorFrequency,
  priorityEnabled: boolean,
  priorityKeywordIds: Set<string>,
  hosted: boolean,
): Promise<MonitorCost[]> {
  const configs = (
    await RankTrackingRepository.getConfigsForProject(projectId)
  ).filter((c) => c.isActive);
  let rankUsd = 0;
  let rankCredits = 0;
  let priorityUsd = 0;
  let priorityCredits = 0;
  for (const config of configs) {
    const keywords = await RankTrackingRepository.getKeywordsForConfig(
      config.id,
    );
    const all = keywords.map((k) => k.keyword);
    const current = config.scheduleInterval;
    if (all.length > 0 && faster(frequency, current)) {
      const raised = estimateScheduledRankCheckCredits(
        all,
        config.devices,
        config.serpDepth,
        frequency,
      );
      const before =
        current === "manual"
          ? { monthlyCostUsd: 0, monthlyCostCredits: 0 }
          : estimateScheduledRankCheckCredits(
              all,
              config.devices,
              config.serpDepth,
              current,
            );
      rankUsd += raised.monthlyCostUsd - before.monthlyCostUsd;
      rankCredits += raised.monthlyCostCredits - before.monthlyCostCredits;
    }
    // With the whole tracker daily, the priority subset adds nothing.
    const priority = keywords
      .filter((k) => priorityKeywordIds.has(k.id))
      .map((k) => k.keyword);
    if (priorityEnabled && frequency !== "daily" && priority.length > 0) {
      const daily = estimateScheduledRankCheckCredits(
        priority,
        config.devices,
        config.serpDepth,
        "daily",
      );
      priorityUsd += daily.monthlyCostUsd;
      priorityCredits += daily.monthlyCostCredits;
    }
  }
  return [
    monitorCost({
      type: "rankings",
      providerUsd: rankUsd,
      credits: rankCredits,
      hosted,
      note:
        rankUsd > 0
          ? `Raises the Rank Tracker to ${frequency} checks.`
          : "Uses the Rank Tracker's existing schedule.",
    }),
    monitorCost({
      type: "rankings_priority",
      providerUsd: priorityUsd,
      credits: priorityCredits,
      hosted,
      note: `${priorityKeywordIds.size} priority keywords checked daily.`,
    }),
  ];
}

async function backlinksCost(
  projectId: string,
  watchedDomainCount: number | undefined,
  hosted: boolean,
) {
  const schedule = await MonitoringRepository.getSchedule(
    projectId,
    "backlinks",
  );
  let domains = DEFAULT_REFERRING_DOMAINS;
  let note = "Estimated before the first run; refined after it.";
  if (schedule?.lastSuccessAt) {
    const history = await MonitoringRepository.completeHistory({
      projectId,
      metrics: ["referring_domains"],
      before: new Date().toISOString(),
      sinceDays: 90,
      perScope: 1,
    });
    const last = history.get("referring_domains|project")?.[0];
    if (last != null) {
      domains = last;
      note = `Based on ${last} referring domains in the last run.`;
    }
  }
  const linkRows = Math.min(domains * LINKS_PER_DOMAIN, MAX_LINK_ROWS);
  // Every link of a marked domain is fetched, one call per page of links.
  const markedLinkCounts =
    watchedDomainCount === undefined
      ? (await BacklinkStateRepository.getMarkedDomains(projectId))
          .slice(0, MAX_MARKED_DOMAINS)
          .map((d) => Math.min(d.backlinksCount ?? 0, MARKED_DOMAIN_LINKS))
      : Array.from({ length: watchedDomainCount }, () => 0);
  const markedRows = markedLinkCounts.reduce((sum, n) => sum + n, 0);
  const calls =
    Math.ceil(domains / PAGE_ROWS) +
    Math.ceil(linkRows / PAGE_ROWS) +
    1 +
    markedLinkCounts.reduce(
      (sum, n) => sum + Math.max(1, Math.ceil(n / PAGE_ROWS)),
      0,
    );
  return monitorCost({
    type: "backlinks",
    providerUsd: backlinksMonthlyUsd({
      calls,
      rows: domains + linkRows + markedRows,
      taskUsd: BACKLINKS_TASK_USD,
      rowUsd: BACKLINKS_ROW_USD,
    }),
    hosted,
    note,
  });
}

async function aiVisibilityCost(projectId: string, hosted: boolean) {
  try {
    const ai = await estimateAiCost({ projectId });
    const current = checksPerMonth(ai.scheduleInterval);
    const extraChecks = Math.max(
      0,
      scheduledChecksPerMonth("weekly") - current,
    );
    return monitorCost({
      type: "ai_visibility",
      providerUsd: ai.providerCostUsd * extraChecks,
      credits: ai.costCredits * extraChecks,
      hosted,
      note:
        extraChecks > 0
          ? "Raises the AI Visibility tracker to weekly checks."
          : "Uses the AI Visibility tracker's existing schedule.",
    });
  } catch {
    return monitorCost({
      type: "ai_visibility",
      providerUsd: 0,
      hosted,
      note: "Set up AI Visibility tracking first.",
    });
  }
}

/** The estimate of a draft, using saved assets for counts the draft omits. */
async function estimate(projectId: string, draft: CostDraft) {
  const hosted = await isHostedServerAuthMode();
  const [profile, assets] = await Promise.all([
    MonitoringRepository.getProfile(projectId),
    MonitoringRepository.getAssets(projectId),
  ]);
  const enabled = new Map<MonitorType, MonitorFrequency>(
    draft.monitors.filter((m) => m.enabled).map((m) => [m.type, m.frequency]),
  );
  const priorityKeywordIds = new Set(
    draft.priorityKeywordIds ??
      assets.flatMap((a) => (a.rankKeywordId ? [a.rankKeywordId] : [])),
  );
  // The setup form lists only the pages people add; setup always keeps the
  // home page as a priority page too, so a draft count is one short.
  const pageCount = Math.min(
    draft.priorityPageCount === undefined
      ? assets.filter((a) => a.type === "page").length
      : draft.priorityPageCount + 1,
    MAX_PERFORMANCE_PAGES,
  );

  const perMonitor: MonitorCost[] = [];
  const rankFrequency = enabled.get("rankings");
  if (rankFrequency || enabled.has("rankings_priority")) {
    const costs = await rankingsCost(
      projectId,
      rankFrequency ?? "weekly",
      enabled.has("rankings_priority"),
      priorityKeywordIds,
      hosted,
    );
    perMonitor.push(...costs.filter((c) => enabled.has(c.type)));
  }
  if (enabled.has("backlinks")) {
    perMonitor.push(
      await backlinksCost(projectId, draft.watchedDomainCount, hosted),
    );
  }
  if (enabled.has("performance")) {
    perMonitor.push(
      monitorCost({
        type: "performance",
        providerUsd: performanceMonthlyUsd(pageCount, LIGHTHOUSE_LIVE_USD),
        hosted,
        note: `${pageCount} priority ${pageCount === 1 ? "page" : "pages"} checked weekly.`,
      }),
    );
  }
  if (enabled.has("ai_visibility")) {
    perMonitor.push(await aiVisibilityCost(projectId, hosted));
  }
  for (const type of enabled.keys()) {
    if (!PAID_MONITORS.includes(type)) {
      perMonitor.push(monitorCost({ type, providerUsd: 0, hosted }));
    }
  }

  const total = totalMonthlyCredits(perMonitor);
  const limit = profile?.monthlyCreditLimit ?? null;
  return {
    hosted,
    perMonitor,
    totalMonthlyCredits: total,
    totalMonthlyUsd:
      Math.round(perMonitor.reduce((s, c) => s + c.monthlyUsd, 0) * 1e4) / 1e4,
    exceedsLimit: hosted && limit !== null && total > limit,
    limit,
  };
}

/** Credits one run of a paid monitor costs now, priced from current assets. */
async function perRun(
  projectId: string,
  monitor: MonitorType,
  frequency: MonitorFrequency,
) {
  if (!PAID_MONITORS.includes(monitor)) return { credits: 0, usd: 0 };
  const monthly = await estimate(projectId, {
    monitors: [{ type: monitor, enabled: true, frequency }],
  });
  return {
    credits: creditsPerRun(monthly.totalMonthlyCredits, frequency),
    // Self-hosted runs spend no credits but still cost provider USD.
    usd: monthly.totalMonthlyUsd / runsPerMonth(frequency),
  };
}

export const MonitoringCostService = { estimate, perRun };
