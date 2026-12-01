import { sortBy } from "remeda";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import { AppError } from "@/server/lib/errors";
import { AI_BOTS } from "@/shared/ai-bots";
import { TrafficAggregatesRepository } from "../repositories/TrafficAggregatesRepository";
import {
  TrafficRepository,
  type DayRange,
} from "../repositories/TrafficRepository";
import { getAiReferralOverview } from "./trafficGa4";

export interface ProjectScope {
  projectId: string;
  organizationId: string;
}

type ViewInput = { from: string; to: string; bots?: string[] };

export const DAY_MS = 86_400_000;
const AI_CATEGORIES: string[] = [
  "ai_assistant",
  "ai_agent",
  "ai_search_crawler",
];
const SEO_CATEGORIES: string[] = ["seo_crawler"];
const STATUS_CLASSES = [2, 3, 4, 5] as const;

export type TrafficCrawlHealth = {
  counts: Record<2 | 3 | 4 | 5, number>;
  rates: Record<2 | 3 | 4 | 5, number>;
  warnings: { "3xx": boolean; "4xx": boolean; "5xx": boolean };
  problems: {
    botId: string;
    name: string;
    operator: string;
    path: string;
    status: number;
    redirectTo: string | null;
    hits: number;
    avgMs: number | null;
    lastSeen: string;
  }[];
};

// ---- small helpers --------------------------------------------------------

export function dayString(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, delta: number) {
  return dayString(new Date(Date.parse(day) + delta * DAY_MS));
}

function daysBetween(from: string, to: string) {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

function botInfo(botId: string) {
  const bot = AI_BOTS.find((b) => b.id === botId);
  return {
    name: bot?.name ?? botId,
    operator: bot?.operator ?? "Unknown",
    category: bot?.category ?? "ai_agent",
  };
}

function groupBotIds(categories: string[], selected?: string[]) {
  return AI_BOTS.filter(
    (b) =>
      categories.includes(b.category) && (!selected || selected.includes(b.id)),
  ).map((b) => b.id);
}

function share(part: number, total: number) {
  return total === 0 ? 0 : part / total;
}

function peakOf(series: { day: string; hits: number }[]) {
  let peak: { day: string; hits: number } | null = null;
  for (const point of series) {
    if (point.hits > 0 && (!peak || point.hits > peak.hits)) peak = point;
  }
  return peak;
}

function dailyTotals(
  rows: { day: string; hits: number }[],
  range: DayRange,
): { day: string; hits: number }[] {
  const byDay = new Map<string, number>();
  for (const row of rows)
    byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.hits);
  return daysBetween(range.from, range.to).map((day) => ({
    day,
    hits: byDay.get(day) ?? 0,
  }));
}

export async function loadProject(scope: ProjectScope) {
  const project = await ProjectRepository.getProjectForOrganization(
    scope.projectId,
    scope.organizationId,
  );
  if (!project) throw new AppError("NOT_FOUND");
  return project;
}

export async function requireSite(scope: ProjectScope) {
  await loadProject(scope);
  const site = await TrafficRepository.getSiteByProject(scope.projectId);
  if (!site) {
    throw new AppError(
      "NOT_FOUND",
      "Connect your site under Traffic → Settings first.",
    );
  }
  return site;
}

/** Shared by the view methods: clamped range, previous range and bot ids. */
async function viewContext(
  scope: ProjectScope,
  input: ViewInput,
  categories: string[],
) {
  const site = await requireSite(scope);
  const dataUntil = addDays(dayString(new Date()), -1);
  const range: DayRange = {
    from: input.from,
    to: input.to > dataUntil ? dataUntil : input.to,
  };
  const length = Math.max(daysBetween(range.from, range.to).length, 1);
  const previous: DayRange = {
    from: addDays(range.from, -length),
    to: addDays(range.from, -1),
  };
  return {
    site,
    dataUntil,
    range,
    previous,
    length,
    botIds: groupBotIds(categories, input.bots),
  };
}

async function buildCrawlHealth(
  siteId: string,
  range: DayRange,
  botIds: string[],
): Promise<TrafficCrawlHealth> {
  const [byClass, problems] = await Promise.all([
    TrafficAggregatesRepository.hitsByStatusClass(siteId, range, botIds),
    TrafficAggregatesRepository.problemRows(siteId, range, botIds, 500),
  ]);
  const counts: Record<2 | 3 | 4 | 5, number> = { 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const statusClass of STATUS_CLASSES) {
    for (const row of byClass) {
      if (row.statusClass === statusClass) counts[statusClass] += row.hits;
    }
  }
  const total = counts[2] + counts[3] + counts[4] + counts[5];
  const rates = {
    2: share(counts[2], total),
    3: share(counts[3], total),
    4: share(counts[4], total),
    5: share(counts[5], total),
  };
  return {
    counts,
    rates,
    warnings: {
      "3xx": rates[3] > 0.1,
      "4xx": rates[4] > 0.05,
      "5xx": rates[5] > 0.01,
    },
    problems: problems.map((p) => ({
      ...p,
      name: botInfo(p.botId).name,
      operator: botInfo(p.botId).operator,
    })),
  };
}

/** Totals, daily series, top pages and crawl health for one bot group. */
async function buildTraffic(
  siteId: string,
  range: DayRange,
  length: number,
  botIds: string[],
) {
  const [rows, uniquePages, topPages, crawlHealth] = await Promise.all([
    TrafficAggregatesRepository.hitsByDayAndBot(siteId, range, botIds),
    TrafficAggregatesRepository.countUniquePages(siteId, range, botIds),
    TrafficAggregatesRepository.topPages(siteId, range, botIds, 20),
    buildCrawlHealth(siteId, range, botIds),
  ]);
  const visits = rows.reduce((sum, r) => sum + r.hits, 0);
  const perBot = new Map<string, number>();
  for (const row of rows) {
    perBot.set(row.botId, (perBot.get(row.botId) ?? 0) + row.hits);
  }
  return {
    totals: {
      visits,
      uniquePages,
      avgPerDay: visits / length,
      peak: peakOf(dailyTotals(rows, range)),
    },
    series: rows,
    perBot,
    topPages,
    crawlHealth,
  };
}

// ---- views ----------------------------------------------------------------

export async function getOverview(scope: ProjectScope, input: ViewInput) {
  const { site, dataUntil, range, previous, botIds } = await viewContext(
    scope,
    input,
    AI_CATEGORIES,
  );
  const assistantIds = groupBotIds(["ai_assistant"], input.bots);
  const [current, before, latest, fetches, ga4] = await Promise.all([
    TrafficAggregatesRepository.hitsByDayAndBot(site.id, range, botIds),
    TrafficAggregatesRepository.hitsByDayAndBot(site.id, previous, botIds),
    TrafficAggregatesRepository.latestHit(site.id, botIds),
    TrafficAggregatesRepository.pageFetches(site.id, range, assistantIds),
    getAiReferralOverview(scope.projectId, range.from, range.to).catch(
      (error: unknown) => {
        if (error instanceof Ga4ReportError) return { error: error.code };
        throw error;
      },
    ),
  ]);

  const currentSeries = dailyTotals(current, range);
  const total = currentSeries.reduce((sum, p) => sum + p.hits, 0);
  const previousTotal = before.reduce((sum, r) => sum + r.hits, 0);

  const byOperator = new Map<string, number>();
  for (const row of current) {
    const { operator } = botInfo(row.botId);
    byOperator.set(operator, (byOperator.get(operator) ?? 0) + row.hits);
  }
  const platformShare = sortBy(
    [...byOperator].map(([operator, hits]) => ({
      operator,
      hits,
      share: share(hits, total),
    })),
    [(p) => p.hits, "desc"],
  );

  const insights: (
    | {
        kind: "change";
        current: number;
        previous: number;
        changePct: number | null;
      }
    | { kind: "top_platform"; operator: string; share: number }
    | { kind: "assistant_fetches"; pages: number; fetches: number }
  )[] = [
    {
      kind: "change",
      current: total,
      previous: previousTotal,
      changePct:
        previousTotal === 0
          ? null
          : ((total - previousTotal) / previousTotal) * 100,
    },
  ];
  const top = platformShare[0];
  if (top) {
    insights.push({
      kind: "top_platform",
      operator: top.operator,
      share: top.share,
    });
  }
  const fetchCount = fetches.reduce((sum, r) => sum + r.hits, 0);
  if (fetchCount > 0) {
    insights.push({
      kind: "assistant_fetches",
      pages: new Set(fetches.map((r) => r.path)).size,
      fetches: fetchCount,
    });
  }

  return {
    dataUntil,
    lastHitAt: site.lastHitAt,
    latestAiVisit: latest ? { ...latest, ...botInfo(latest.botId) } : null,
    platformShare,
    visitsOverTime: {
      current: currentSeries,
      previous: dailyTotals(before, previous),
      total,
      previousTotal,
      peak: peakOf(currentSeries),
    },
    insights,
    ga4,
  };
}

export async function getAiTraffic(scope: ProjectScope, input: ViewInput) {
  const { site, dataUntil, range, length, botIds } = await viewContext(
    scope,
    input,
    AI_CATEGORIES,
  );
  const assistantIds = groupBotIds(["ai_assistant"], input.bots);
  const [core, fetchRows, recent, citationPages] = await Promise.all([
    buildTraffic(site.id, range, length, botIds),
    TrafficAggregatesRepository.pageFetches(site.id, range, assistantIds),
    TrafficAggregatesRepository.listHits(site.id, {
      range,
      botIds,
      limit: 100,
    }),
    TrafficAggregatesRepository.countUniquePages(
      site.id,
      range,
      groupBotIds(["ai_assistant"], input.bots).filter(
        (id) => id === "ChatGPT-User",
      ),
    ),
  ]);

  return {
    dataUntil,
    totals: { ...core.totals, estimatedCitations: citationPages },
    series: core.series,
    platforms: sortBy(
      [...core.perBot].map(([botId, hits]) => ({
        botId,
        ...botInfo(botId),
        hits,
        share: share(hits, core.totals.visits),
      })),
      [(p) => p.hits, "desc"],
    ),
    topPages: core.topPages,
    recentVisits: recent
      .filter((r) => r.verified)
      .slice(0, 20)
      .map((r) => ({ ...r, ...botInfo(r.botId) })),
    crawlHealth: core.crawlHealth,
    assistantFetches: {
      potentialMentions: fetchRows.reduce((sum, r) => sum + r.hits, 0),
      uniquePages: new Set(fetchRows.map((r) => r.path)).size,
      pages: sortBy(
        fetchRows.map((r) => ({
          path: r.path,
          botId: r.botId,
          fetches: r.hits,
          lastFetchDay: r.lastDay,
        })),
        [(p) => p.fetches, "desc"],
      ).slice(0, 50),
    },
  };
}

export async function getSeoCrawlers(scope: ProjectScope, input: ViewInput) {
  const { site, dataUntil, range, length, botIds } = await viewContext(
    scope,
    input,
    SEO_CATEGORIES,
  );
  const core = await buildTraffic(site.id, range, length, botIds);
  return {
    dataUntil,
    totals: core.totals,
    series: core.series,
    crawlers: sortBy(
      [...core.perBot].map(([botId, hits]) => ({
        botId,
        name: botInfo(botId).name,
        operator: botInfo(botId).operator,
        hits,
        share: share(hits, core.totals.visits),
      })),
      [(c) => c.hits, "desc"],
    ),
    topPages: core.topPages,
    crawlHealth: core.crawlHealth,
  };
}

const LOGS_PAGE_SIZE = 100;

export async function getLogs(
  scope: ProjectScope,
  input: ViewInput & { statusClass?: number; cursor?: string },
) {
  const site = await requireSite(scope);
  let cursor: { ts: string; id: string } | undefined;
  if (input.cursor) {
    const split = input.cursor.lastIndexOf("|");
    if (split <= 0 || split === input.cursor.length - 1) {
      throw new AppError("VALIDATION_ERROR", "Invalid cursor.");
    }
    cursor = {
      ts: input.cursor.slice(0, split),
      id: input.cursor.slice(split + 1),
    };
  }
  const hits = await TrafficAggregatesRepository.listHits(site.id, {
    range: { from: input.from, to: input.to },
    botIds: input.bots,
    statusClass: input.statusClass,
    cursor,
    limit: LOGS_PAGE_SIZE + 1,
  });
  const page = hits.slice(0, LOGS_PAGE_SIZE);
  const last = page.at(-1);
  return {
    rows: page.map((r) => ({ ...r, ...botInfo(r.botId) })),
    nextCursor:
      hits.length > LOGS_PAGE_SIZE && last ? `${last.ts}|${last.id}` : null,
  };
}
