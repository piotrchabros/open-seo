import { env } from "cloudflare:workers";
import { groupBy, sortBy } from "remeda";
import {
  checkUsageCreditsDepleted,
  type BillingCustomerContext,
} from "@/server/billing/subscription";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { refillCalendar } from "@/server/features/content-plan/services/planRefill";
import { toPlanItem } from "@/server/features/content-plan/services/planView";
import { buildTopicBrief } from "@/server/features/content-plan/services/topicBrief";
import { planTopicBuild } from "@/server/features/content-plan/services/topicBuildPlan";
import { applyTopicAction } from "@/server/features/content-plan/services/topicDecisions";
import { placeFanOutQuery } from "@/server/features/content-plan/services/topicFanOut";
import {
  collectSearch,
  scoreTopics,
} from "@/server/features/content-plan/services/topicFreeSteps";
import { keywordStems } from "@/server/features/content-plan/services/topicGrouping";
import {
  cannibalizedKeywords,
  isRelatedPrompt,
} from "@/server/features/content-plan/services/topicScoring";
import {
  filterTopics,
  toBuildView,
  toKeywordRow,
  toTopicRow,
} from "@/server/features/content-plan/services/topicViews";
import { searchWindow } from "@/server/features/content-plan/services/topicSearchData";
import type {
  Market,
  StoredKeyword,
  StoredTopic,
} from "@/server/features/content-plan/types";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  finishGrowthJob,
  growthJobStopped,
  startGrowthJob,
} from "@/server/workflows/growthJobs";
import { resolveKeywordDataLanguage } from "@/shared/keyword-locations";
import type {
  ContentTopicAction,
  ContentTopicDetail,
  ContentTopicList,
  ContentTopicRow,
  TopicBuildEstimate,
  TopicMissing,
  contentTopicListSchema,
} from "@/types/schemas/contentPlan";
import type { z } from "zod";

const repo = ContentTopicRepository;

// A frozen workflow reports "running" for good. With every step at its time
// limit, a build of a large project takes about 2 h.
const STUCK_AFTER_MS = 3 * 60 * 60_000;

async function getProject(projectId: string) {
  const project = await AiVisibilityRepository.getProject(projectId);
  if (!project) throw new AppError("NOT_FOUND", "Project not found.");
  return project;
}

/** Interrupts the active build when its workflow stopped without finishing it. */
async function takeOverStaleBuild(projectId: string) {
  const build = await repo.getActiveBuild(projectId);
  if (!build?.instanceId) return;
  const { instanceId, createdAt } = build;
  if (!(await growthJobStopped(env, instanceId, createdAt, STUCK_AFTER_MS)))
    return;
  console.warn(`[content-topics] ${build.id} workflow stopped; interrupting`);
  const finished = await repo.finishBuild(projectId, build.id, {
    status: "interrupted",
    partialReason: null,
    error: "INTERNAL_ERROR",
    keywordCount: null,
    completedAt: new Date().toISOString(),
  });
  if (finished) await finishGrowthJob(projectId, build.instanceId);
}

/** Builds, period changes and merges do not run beside a build. */
async function requireNoActiveBuild(projectId: string) {
  await takeOverStaleBuild(projectId);
  const active = await repo.getActiveBuild(projectId);
  if (active)
    throw new AppError(
      "CONFLICT",
      `A topic build is already running (${active.id}).`,
    );
}

async function estimateBuild(projectId: string): Promise<TopicBuildEstimate> {
  await takeOverStaleBuild(projectId);
  return (await planTopicBuild(await getProject(projectId))).estimate;
}

async function startBuild(input: {
  customer: BillingCustomerContext & { projectId: string };
  maxCostUsd: number;
}): Promise<{ buildId: string }> {
  const { customer } = input;
  const { projectId, organizationId } = customer;
  await requireNoActiveBuild(projectId);

  const { estimate, window } = await planTopicBuild(
    await getProject(projectId),
  );
  if (Math.round(estimate.costUsd * 1e6) > Math.round(input.maxCostUsd * 1e6))
    throw new AppError(
      "VALIDATION_ERROR",
      "The estimate changed. Review the new cost before starting.",
    );
  // Only a depleted balance refuses: the estimate is an upper bound.
  if (
    estimate.costUsd > 0 &&
    (await isHostedServerAuthMode()) &&
    (await checkUsageCreditsDepleted(customer)).depleted
  )
    throw new AppError(
      "INSUFFICIENT_CREDITS",
      "Not enough credits to build content topics.",
    );

  const buildId = crypto.randomUUID();
  const instanceId = crypto.randomUUID();
  await repo.createBuild({
    id: buildId,
    projectId,
    status: "queued",
    instanceId,
    groupingMode: estimate.groupingMode,
    locationCode: estimate.market.locationCode,
    languageCode: estimate.market.languageCode,
    searchFrom: window.from,
    searchTo: window.to,
    estimatedCostUsd: estimate.costUsd,
    capUsd: estimate.costUsd,
    createdByUserId: customer.userId,
    createdAt: new Date().toISOString(),
  });
  try {
    await startGrowthJob(env, {
      kind: "topicBuild",
      projectId,
      organizationId,
      subjectId: instanceId,
      customer,
      buildId,
    });
  } catch (error) {
    await repo.finishBuild(projectId, buildId, {
      status: "interrupted",
      partialReason: null,
      error: "INTERNAL_ERROR",
      keywordCount: null,
      completedAt: new Date().toISOString(),
    });
    throw error;
  }
  return { buildId };
}

/** The project's market, as the build stores its keyword data. */
async function marketOf(projectId: string): Promise<Market> {
  const { locationCode, languageCode } = await getProject(projectId);
  return {
    locationCode,
    languageCode: resolveKeywordDataLanguage(locationCode, languageCode),
  };
}

async function loadPlan(projectId: string) {
  const market = await marketOf(projectId);
  const [topics, keywords, sources, pages, days, items] = await Promise.all([
    repo.listTopics(projectId),
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
    repo.listPages(projectId),
    repo.getCannibalizationDays(projectId),
    ContentPlanRepository.listItems(projectId),
  ]);
  return {
    market,
    topics,
    keywords,
    sourcesByKeyword: groupBy(sources, (s) => s.keywordId),
    pagesByKeyword: groupBy(pages, (p) => p.keywordId),
    days,
    itemByTopic: new Map(items.map((i) => [i.topicId, toPlanItem(i)])),
  };
}

type Plan = Awaited<ReturnType<typeof loadPlan>>;

function planTopicRow(
  plan: Plan,
  topic: StoredTopic,
  keywords: StoredKeyword[],
): ContentTopicRow {
  const pages = keywords.flatMap((k) => plan.pagesByKeyword[k.id] ?? []);
  return toTopicRow(
    topic,
    keywords,
    keywords.flatMap((k) => plan.sourcesByKeyword[k.id] ?? []),
    cannibalizedKeywords(pages).size > 0,
    plan.itemByTopic.get(topic.id) ?? null,
  );
}

/** What the stored data lacks; read from the plan, so nothing is bought. */
function missingOf(
  keywords: Plan["keywords"],
  sourcesByKeyword: Plan["sourcesByKeyword"],
  build: ContentTopicList["build"],
): TopicMissing[] {
  const missing: TopicMissing[] = [];
  if (!keywords.some((k) => k.searchFrom)) missing.push("search_console");
  if (!keywords.some((k) => k.metricsFetchedAt)) missing.push("keyword_data");
  if (
    !keywords.some((k) =>
      sourcesByKeyword[k.id]?.some((s) => s.source === "competitor"),
    )
  )
    missing.push("competitors");
  if (build?.groupingMode === "rule") missing.push("model");
  return missing;
}

type TopicFilters = z.infer<typeof contentTopicListSchema>;

async function getTopics(
  input: { projectId: string } & TopicFilters,
): Promise<ContentTopicList> {
  const { projectId, ...filters } = input;
  await takeOverStaleBuild(projectId);
  const plan = await loadPlan(projectId);
  const build = toBuildView(await repo.getLatestBuild(projectId));
  const byTopic = groupBy(
    plan.keywords.filter((k) => k.topicId),
    (k) => k.topicId ?? "",
  );
  const rows = plan.topics.flatMap((topic) => {
    const keywords = byTopic[topic.id] ?? [];
    // An emptied topic stays stored for its action but is not shown.
    if (keywords.length === 0 && !topic.actionId) return [];
    return [planTopicRow(plan, topic, keywords)];
  });
  const keywordTexts = new Map(
    Object.entries(byTopic).map(([id, ks]) => [id, ks.map((k) => k.keyword)]),
  );
  const searched = plan.keywords.find((k) => k.searchFrom);
  return {
    topics: filterTopics(rows, keywordTexts, filters),
    // Sorted, so the MCP tool can page it.
    setAside: sortBy(
      plan.keywords.filter((k) => !k.topicId && k.setAsideReason),
      (k) => k.keyword,
    ).map((k) =>
      toKeywordRow(
        k,
        plan.sourcesByKeyword[k.id] ?? [],
        plan.pagesByKeyword[k.id] ?? [],
      ),
    ),
    market: plan.market,
    build,
    searchPeriod: {
      from: searched?.searchFrom ?? null,
      to: searched?.searchTo ?? null,
      days: plan.days,
    },
    missing: missingOf(plan.keywords, plan.sourcesByKeyword, build),
  };
}

async function getTopic(input: {
  projectId: string;
  organizationId: string;
  topicId: string;
}): Promise<ContentTopicDetail> {
  const { projectId } = input;
  const plan = await loadPlan(projectId);
  const topic = plan.topics.find((t) => t.id === input.topicId);
  if (!topic) throw new AppError("NOT_FOUND", "Topic not found.");
  const keywords = plan.keywords.filter((k) => k.topicId === topic.id);
  const pages = keywords.flatMap((k) => plan.pagesByKeyword[k.id] ?? []);
  const row = planTopicRow(plan, topic, keywords);
  const keywordRows = keywords.map((k) =>
    toKeywordRow(
      k,
      plan.sourcesByKeyword[k.id] ?? [],
      plan.pagesByKeyword[k.id] ?? [],
    ),
  );
  const mainStems = keywordStems(row.mainKeyword ?? "");
  const prompts = (
    (await AiVisibilityRepository.getConfiguration(projectId))?.prompts ?? []
  )
    .filter(
      (p) => !p.archived && isRelatedPrompt(mainStems, keywordStems(p.text)),
    )
    .map((p) => ({ id: p.id, text: p.text, topic: p.topic }));
  const byId = new Map(keywords.map((k) => [k.id, k.keyword]));
  return {
    topic: row,
    keywords: keywordRows,
    cannibalization: [...cannibalizedKeywords(pages)].map(([id, rows]) => ({
      keyword: byId.get(id) ?? "",
      pages: rows.map((p) => ({
        url: p.url,
        clicks: p.clicks,
        impressions: p.impressions,
        position: p.position,
      })),
    })),
    prompts,
    brief: await buildTopicBrief({
      projectId,
      organizationId: input.organizationId,
      languageCode: plan.market.languageCode,
      topic: row,
      keywords: keywordRows,
      prompts,
    }),
  };
}

/** Reads Search Console again for the stored keywords and rescores the undecided topics. */
async function refreshSearchData(input: {
  projectId: string;
  days: 28 | 90 | 180;
}): Promise<{ refreshed: boolean }> {
  const { projectId, days } = input;
  await requireNoActiveBuild(projectId);
  const market = await marketOf(projectId);
  await repo.setCannibalizationDays(projectId, days);
  const window = searchWindow(days);
  const { state } = await collectSearch(projectId, market, window, false);
  if (state !== "ok") return { refreshed: false };
  await scoreTopics({ projectId, market, window, searchRead: true });
  await refillCalendar(projectId);
  return { refreshed: true };
}

/** Scores exactly these topics from stored data and marks their main keyword. */
async function rescoreTopics(
  projectId: string,
  market: Market,
  topicIds: string[],
) {
  await scoreTopics({
    projectId,
    market,
    window: searchWindow(await repo.getCannibalizationDays(projectId)),
    searchRead: false,
    topicIds: new Set(topicIds),
  });
}

async function updateTopic(input: {
  projectId: string;
  action: ContentTopicAction;
}): Promise<{ topics: ContentTopicRow[] }> {
  const { projectId, action } = input;
  // A build's grouping would move the keywords of the topics being merged.
  if (action.type === "merge") await requireNoActiveBuild(projectId);
  const market = await marketOf(projectId);
  const { changed, rescore } = await applyTopicAction(
    projectId,
    market,
    action,
  );
  if (rescore.length > 0) await rescoreTopics(projectId, market, rescore);
  if (action.type === "merge") await refillCalendar(projectId);
  const plan = await loadPlan(projectId);
  return {
    topics: plan.topics
      .filter((t) => changed.includes(t.id))
      .map((topic) =>
        planTopicRow(
          plan,
          topic,
          plan.keywords.filter((k) => k.topicId === topic.id),
        ),
      ),
  };
}

/** Adds a collected fan-out query to a matching topic, or opens one for it. */
async function addFanOutQuery(input: {
  projectId: string;
  query: string;
}): Promise<{ topicId: string; alreadyAdded: boolean }> {
  const { projectId } = input;
  // A build's keyword writes would collide with this one.
  await requireNoActiveBuild(projectId);
  const market = await marketOf(projectId);
  const { topicId, alreadyAdded, rescore } = await placeFanOutQuery(
    projectId,
    market,
    input.query,
  );
  if (rescore) await rescoreTopics(projectId, market, [topicId]);
  return { topicId, alreadyAdded };
}

export const ContentTopicService = {
  estimateBuild,
  startBuild,
  getTopics,
  getTopic,
  refreshSearchData,
  updateTopic,
  addFanOutQuery,
  marketOf,
};
