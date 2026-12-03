import { env } from "cloudflare:workers";
import { sortBy, unique } from "remeda";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { aiBrandNames } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import {
  readFanOutKeys,
  selectFanOutKeywords,
} from "@/server/features/content-plan/services/topicFanOut";
import {
  isGroupable,
  keywordStems,
  selectNewKeywords,
} from "@/server/features/content-plan/services/topicGrouping";
import {
  canGroupWithModel,
  GROUPING_BATCH_SIZE,
  GROUPING_CALL_MAX_USD,
} from "@/server/features/content-plan/services/topicModelGrouping";
import {
  readSearchQueries,
  searchWindow,
} from "@/server/features/content-plan/services/topicSearchData";
import type {
  Market,
  SearchQuery,
  StoredKeyword,
  StoredSource,
  StoredTopic,
} from "@/server/features/content-plan/types";
import { KeywordResearchRepository } from "@/server/features/keywords/repositories/KeywordResearchRepository";
import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { isAdsKeyword } from "@/server/lib/dataforseo/google-ads";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { hasDataforseoAccess } from "@/server/lib/provider-access";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { ownBrandName } from "@/shared/ai-visibility";
import { creditsForProviderUsd } from "@/shared/billing";
import {
  getKeywordDataProvider,
  isLabsLocationCode,
  resolveKeywordDataLanguage,
} from "@/shared/keyword-locations";
import type {
  TopicBuildEstimate,
  TopicMissing,
} from "@/types/schemas/contentPlan";

/** Keywords per paid metrics call. */
export const METRICS_BATCH_SIZE = 700;
const MAX_COMPETITORS = 5;
/** Keywords bought per competitor. */
export const COMPETITOR_ROWS = 200;
const FRESH_DAYS = 30;
const DAY_MS = 86_400_000;

type PlanProject = {
  id: string;
  name: string;
  brandName: string | null;
  domain: string | null;
  locationCode: number;
  languageCode: string;
};

type MetricsCandidate = Pick<
  StoredKeyword,
  "keyword" | "setAsideReason" | "topicId" | "metricsFetchedAt"
>;

const round6 = (usd: number) => Math.round(usd * 1e6) / 1e6;

function isFresh(fetchedAt: string | null, now: Date): boolean {
  return (
    fetchedAt !== null &&
    now.getTime() - Date.parse(fetchedAt) < FRESH_DAYS * DAY_MS
  );
}

/** Whether a build buys this keyword's metrics: not set aside or rejected, valid for Ads, and missing or stale. */
export function needsMetrics(
  keyword: MetricsCandidate,
  topicById: ReadonlyMap<string, Pick<StoredTopic, "status">>,
  now: Date | string,
): boolean {
  if (keyword.setAsideReason !== null) return false;
  if (keyword.topicId && topicById.get(keyword.topicId)?.status === "rejected")
    return false;
  return (
    isAdsKeyword(keyword.keyword) &&
    !isFresh(keyword.metricsFetchedAt, new Date(now))
  );
}

/** Keywords that count against the 2,000 limit; saved, fan-out and user ones do not. */
export function countLimited(
  keywords: Pick<StoredKeyword, "id">[],
  sources: Pick<StoredSource, "keywordId" | "source">[],
): number {
  const exempt = new Set(
    sources
      .filter((s) => ["saved", "fan_out", "user"].includes(s.source))
      .map((s) => s.keywordId),
  );
  return keywords.filter((k) => !exempt.has(k.id)).length;
}

/** The Search Console queries a build adds, best first, up to the keyword limit. */
export function selectSearchKeywords(
  stored: Pick<StoredKeyword, "id" | "keyword">[],
  sources: Pick<StoredSource, "keywordId" | "source">[],
  rows: SearchQuery[],
): string[] {
  return selectNewKeywords(
    countLimited(stored, sources),
    new Set(stored.map((k) => k.keyword)),
    sortBy(
      rows,
      [(r) => r.clicks, "desc"],
      [(r) => r.impressions, "desc"],
      [(r) => r.keyword, "asc"],
    ).map((r) => r.keyword),
  );
}

/** Upper-bound raw USD for buying metrics of these keywords, in batches. */
export function metricsCostUsd(keywords: string[], market: Market): number {
  const price =
    getKeywordDataProvider(market.locationCode) === "google_ads"
      ? dataforseoPricing.keywords.adsSearchVolume
      : dataforseoPricing.labs.keywordOverview;
  let total = 0;
  for (let i = 0; i < keywords.length; i += METRICS_BATCH_SIZE) {
    total += price({
      keywords: keywords.slice(i, i + METRICS_BATCH_SIZE),
      ...market,
    });
  }
  return total;
}

/** The first five competitors whose keywords are missing or older than 30 days. */
export async function staleCompetitors(
  projectId: string,
  market: Market,
): Promise<string[]> {
  const [competitors, fresh] = await Promise.all([
    ProjectContextRepository.listCompetitors(projectId),
    ContentTopicRepository.listFreshFetches(
      projectId,
      market,
      new Date(Date.now() - FRESH_DAYS * DAY_MS),
    ),
  ]);
  return competitors
    .slice(0, MAX_COMPETITORS)
    .map((c) => c.domain)
    .filter((domain) => !fresh.includes(domain));
}

/** What the project offers and who it competes with, for set-aside and fit. */
export async function loadOfferContext(project: PlanProject, market: Market) {
  const [sections, competitors, configuration, saved, researchKeywords] =
    await Promise.all([
      ProjectContextRepository.listSections(project.id),
      ProjectContextRepository.listCompetitors(project.id),
      AiVisibilityRepository.getConfiguration(project.id),
      KeywordResearchRepository.listSavedKeywordsByProject({
        projectId: project.id,
      }),
      AiVisibilityRepository.listResearchKeywords(project.id),
    ]);
  const prompts = (configuration?.prompts ?? [])
    .filter((p) => !p.archived)
    .map((p) => ({ id: p.id, text: p.text, topic: p.topic }));
  const savedKeywords = saved.rows
    .filter(
      ({ row }) =>
        row.locationCode === market.locationCode &&
        row.languageCode === market.languageCode,
    )
    .map(({ row }) => normalizeKeyword(row.keyword));
  const offerText = [
    ...sections.map((s) => s.content),
    ...researchKeywords,
  ].join("\n");
  const vocabulary = new Set(
    keywordStems(
      [offerText, ...prompts.map((p) => p.text), ...savedKeywords].join("\n"),
    ),
  );
  const brandNames = (name: string, domain: string, own: boolean) =>
    aiBrandNames({ name, domain, own }).filter(Boolean);
  return {
    vocabulary,
    offerText,
    ownBrandNames: brandNames(
      ownBrandName(project),
      project.domain ?? "",
      true,
    ),
    competitorBrandNames: competitors.flatMap((c) =>
      brandNames(c.name ?? c.domain, c.domain, false),
    ),
    prompts,
    savedKeywords,
    researchKeywords: researchKeywords.map(normalizeKeyword),
  };
}

/**
 * The estimate of a build, and the market and Search Console window the build
 * will use. Estimate and start both call this, so the cap equals the estimate.
 * Competitor keywords are stored with the metrics Labs returns, so metrics are
 * only ever bought for keywords known here.
 */
export async function planTopicBuild(project: PlanProject) {
  const market: Market = {
    locationCode: project.locationCode,
    languageCode: resolveKeywordDataLanguage(
      project.locationCode,
      project.languageCode,
    ),
  };
  const days = await ContentTopicRepository.getCannibalizationDays(project.id);
  const window = searchWindow(days);
  const [
    stored,
    sources,
    topics,
    search,
    offer,
    competitors,
    fanOutKeys,
    hasData,
    hosted,
  ] = await Promise.all([
    ContentTopicRepository.listKeywords(project.id, market),
    ContentTopicRepository.listSources(project.id),
    ContentTopicRepository.listTopics(project.id),
    readSearchQueries(project.id, window),
    loadOfferContext(project, market),
    staleCompetitors(project.id, market),
    readFanOutKeys(project.id, market.locationCode),
    hasDataforseoAccess(),
    isHostedServerAuthMode(),
  ]);
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const storedSet = new Set(stored.map((k) => k.keyword));

  const storedCount = countLimited(stored, sources);
  const searchRows = search.state === "ok" ? search.rows : [];
  const selected = selectSearchKeywords(stored, sources, searchRows);

  const now = new Date();
  const candidates = new Map<string, MetricsCandidate>(
    stored.map((k) => [k.keyword, k]),
  );
  const added = unique([
    ...selected,
    ...offer.savedKeywords,
    ...offer.researchKeywords,
    // The same selection as the build's collect-stored step.
    ...selectFanOutKeywords(stored, sources, fanOutKeys),
  ]).filter((keyword) => !storedSet.has(keyword));
  for (const keyword of added) {
    candidates.set(keyword, {
      keyword,
      setAsideReason: null,
      topicId: null,
      metricsFetchedAt: null,
    });
  }
  const stale = [...candidates.values()].filter((k) =>
    needsMetrics(k, topicById, now),
  );
  const freshKeywords = [...candidates.values()].filter((k) =>
    isFresh(k.metricsFetchedAt, now),
  ).length;

  const competitorsRun = hasData && isLabsLocationCode(market.locationCode);
  const competitorUsd = competitorsRun
    ? competitors.reduce(
        (sum, target) =>
          sum +
          dataforseoPricing.domain.rankedKeywords({
            target,
            ...market,
            limit: COMPETITOR_ROWS,
          }),
        0,
      )
    : 0;
  const dataCostUsd = round6(
    hasData
      ? metricsCostUsd(
          stale.map((k) => k.keyword),
          market,
        ) + competitorUsd
      : 0,
  );

  const room = Math.max(0, 2000 - storedCount - selected.length);
  const competitorKeywords = competitorsRun
    ? Math.min(COMPETITOR_ROWS * competitors.length, room)
    : 0;
  const groupable =
    stored.filter((k) => isGroupable(k, topicById)).length +
    added.length +
    competitorKeywords;
  const useModel = canGroupWithModel(env);
  const modelCostUsd = round6(
    useModel
      ? Math.ceil(groupable / GROUPING_BATCH_SIZE) *
          (GROUPING_CALL_MAX_USD ?? 0)
      : 0,
  );

  const missing: TopicMissing[] = [];
  if (search.state !== "ok") missing.push("search_console");
  if (!hasData) missing.push("keyword_data");
  if (!competitors.length || !competitorsRun) missing.push("competitors");
  if (!useModel) missing.push("model");

  const costUsd = round6(dataCostUsd + modelCostUsd);
  const estimate: TopicBuildEstimate = {
    costUsd,
    costCredits: hosted ? creditsForProviderUsd(costUsd) : null,
    dataCostUsd,
    modelCostUsd,
    freshKeywords,
    staleKeywords: stale.length,
    competitors: competitorsRun ? competitors : [],
    groupingMode: useModel ? "model" : "rule",
    market,
    missing,
  };
  return { estimate, market, window };
}
