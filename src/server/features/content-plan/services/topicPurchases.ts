import { sortBy, uniqueBy } from "remeda";
import { z } from "zod";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import {
  COMPETITOR_ROWS,
  countLimited,
  loadOfferContext,
  METRICS_BATCH_SIZE,
  metricsCostUsd,
  needsMetrics,
  staleCompetitors,
} from "@/server/features/content-plan/services/topicBuildPlan";
import {
  isGroupable,
  selectNewKeywords,
} from "@/server/features/content-plan/services/topicGrouping";
import {
  GROUPING_BATCH_SIZE,
  GROUPING_CALL_MAX_USD,
  groupKeywordsWithModel,
} from "@/server/features/content-plan/services/topicModelGrouping";
import type { Market, MetricInput } from "@/server/features/content-plan/types";
import { mapKeywordItem } from "@/server/features/domain/services/domainKeywordMapper";
import {
  normalizeIntent,
  normalizeKeyword,
} from "@/server/features/keywords/services/research/helpers";
import {
  createDataforseoClient,
  fetchKeywordMetricsForList,
  type DomainRankedKeywordItem,
} from "@/server/lib/dataforseo";
import { DataforseoChargedTaskError } from "@/server/lib/dataforseo/envelope";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { asAppError, describeError } from "@/server/lib/errors";
import {
  getKeywordDataProvider,
  isLabsLocationCode,
} from "@/shared/keyword-locations";

type PurchaseJob = {
  projectId: string;
  organizationId: string;
  customer: BillingCustomerContext & { projectId: string };
  buildId: string;
};

type PurchaseOutcome = {
  outcome:
    | "ok"
    | "done"
    | "cap_reached"
    | "credits"
    | "source_failed"
    | "model_failed"
    | "stopped";
  /** The last keyword handled; the next batch starts after it. */
  cursor: string | null;
};

async function getRunningBuild({ projectId, buildId }: PurchaseJob) {
  const build = await ContentTopicRepository.getBuild(projectId, buildId);
  if (build?.status !== "running") return null;
  const { locationCode, languageCode } = build;
  return { ...build, market: { locationCode, languageCode } };
}

function passesCap(
  build: { actualCostUsd: number; capUsd: number },
  maxCostUsd: number,
): boolean {
  return (
    Math.round((build.actualCostUsd + maxCostUsd) * 1e6) >
    Math.round(build.capUsd * 1e6)
  );
}

function failureOutcome(
  job: PurchaseJob,
  error: unknown,
  failed: "source_failed" | "model_failed",
) {
  if (asAppError(error)?.code === "INSUFFICIENT_CREDITS") return "credits";
  console.warn(
    `content_plan.${failed}`,
    job.projectId,
    job.buildId,
    describeError(error),
  );
  return failed;
}

/** Records what a failed DataForSEO call was still charged. */
async function saveDataFailure(
  job: PurchaseJob,
  market: Market,
  error: unknown,
) {
  await ContentTopicRepository.savePurchase(job.projectId, job.buildId, {
    costUsd:
      error instanceof DataforseoChargedTaskError ? error.billing.costUsd : 0,
    market,
    now: new Date().toISOString(),
    metrics: [],
  });
  return failureOutcome(job, error, "source_failed");
}

// The keyword data ranked_keywords returns beyond what mapKeywordItem reads.
const rankedKeywordDataSchema = z
  .object({
    keyword_info: z
      .object({
        competition: z.number().nullish(),
        monthly_searches: z
          .array(
            z.object({
              year: z.number(),
              month: z.number(),
              search_volume: z.number().nullish(),
            }),
          )
          .nullish(),
      })
      .nullish()
      .catch(null),
    search_intent_info: z
      .object({ main_intent: z.string().nullish() })
      .nullish()
      .catch(null),
  })
  .nullish();

function toCompetitorKeyword(
  item: DomainRankedKeywordItem,
): (MetricInput & { position: number | null }) | null {
  const row = mapKeywordItem(item);
  const keyword = normalizeKeyword(row?.keyword ?? "");
  if (!row || !keyword) return null;
  const data = rankedKeywordDataSchema.parse(item.keyword_data);
  return {
    keyword,
    position: row.position,
    searchVolume: row.searchVolume,
    cpc: row.cpc,
    competition: data?.keyword_info?.competition ?? null,
    keywordDifficulty: row.keywordDifficulty,
    intent: normalizeIntent(data?.search_intent_info?.main_intent),
    monthlySearches: (data?.keyword_info?.monthly_searches ?? []).map((m) => ({
      year: m.year,
      month: m.month,
      searchVolume: m.search_volume ?? 0,
    })),
  };
}

/**
 * Buys a competitor's top keywords with their metrics, unless its last fetch is
 * current. New keywords are stored up to the project's keyword limit.
 */
export async function buyCompetitor(
  job: PurchaseJob,
  domain: string,
): Promise<PurchaseOutcome> {
  const { projectId, buildId } = job;
  const build = await getRunningBuild(job);
  if (!build) return { outcome: "stopped", cursor: null };
  const { market } = build;
  if (
    !isLabsLocationCode(market.locationCode) ||
    !(await staleCompetitors(projectId, market)).includes(domain)
  ) {
    return { outcome: "done", cursor: null };
  }
  const request = { target: domain, ...market, limit: COMPETITOR_ROWS };
  const price = dataforseoPricing.domain.rankedKeywords;
  if (passesCap(build, price(request))) {
    return { outcome: "cap_reached", cursor: null };
  }

  let items: DomainRankedKeywordItem[];
  try {
    const page = await createDataforseoClient(
      job.customer,
    ).domain.rankedKeywords({
      ...request,
      orderBy: ["ranked_serp_element.serp_item.etv,desc"],
      itemTypes: ["organic"],
      creditFeature: "content_topics",
    });
    items = page.items;
  } catch (error) {
    return {
      outcome: await saveDataFailure(job, market, error),
      cursor: null,
    };
  }

  // A domain can rank twice for one keyword; the first has the most traffic.
  const rows = uniqueBy(
    items.flatMap((item) => toCompetitorKeyword(item) ?? []),
    (row) => row.keyword,
  );
  const [stored, sources] = await Promise.all([
    ContentTopicRepository.listKeywords(projectId, market),
    ContentTopicRepository.listSources(projectId),
  ]);
  const storedByKeyword = new Map(stored.map((k) => [k.keyword, k]));
  const added = new Set(
    selectNewKeywords(
      countLimited(stored, sources),
      new Set(storedByKeyword.keys()),
      rows.map((row) => row.keyword),
    ),
  );
  const kept = rows.filter(
    ({ keyword }) => storedByKeyword.has(keyword) || added.has(keyword),
  );
  const now = new Date().toISOString();
  await ContentTopicRepository.savePurchase(projectId, buildId, {
    costUsd: price({ ...request, limit: items.length }),
    market,
    now,
    // Current metrics stay as they are.
    metrics: kept.filter(({ keyword }) => {
      const known = storedByKeyword.get(keyword);
      return (
        !known ||
        needsMetrics({ ...known, setAsideReason: null }, new Map(), now)
      );
    }),
    keywords: kept.map(({ keyword, position }) => ({
      keyword,
      source: "competitor",
      detail: domain,
      position,
    })),
    fetch: { competitorDomain: domain, rowCount: items.length },
  });
  return { outcome: "ok", cursor: null };
}

/** Buys the next batch of missing or stale metrics, in keyword order. */
export async function buyMetrics(
  job: PurchaseJob,
  after: string | null,
): Promise<PurchaseOutcome> {
  const { projectId, buildId } = job;
  const build = await getRunningBuild(job);
  if (!build) return { outcome: "stopped", cursor: after };
  const { market } = build;
  const [stored, topics] = await Promise.all([
    ContentTopicRepository.listKeywords(projectId, market),
    ContentTopicRepository.listTopics(projectId),
  ]);
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const now = new Date();
  const keywords = sortBy(
    stored.filter(
      (k) =>
        (after === null || k.keyword > after) &&
        needsMetrics(k, topicById, now),
    ),
    (k) => k.keyword,
  )
    .slice(0, METRICS_BATCH_SIZE)
    .map((k) => k.keyword);
  const cursor = keywords.at(-1) ?? null;
  if (cursor === null) return { outcome: "done", cursor: after };
  const maxCostUsd = metricsCostUsd(keywords, market);
  if (passesCap(build, maxCostUsd)) {
    return { outcome: "cap_reached", cursor: after };
  }

  let rows: Awaited<ReturnType<typeof fetchKeywordMetricsForList>>;
  try {
    rows = await fetchKeywordMetricsForList(
      createDataforseoClient(job.customer),
      { keywords, ...market, creditFeature: "content_topics" },
    );
  } catch (error) {
    return { outcome: await saveDataFailure(job, market, error), cursor };
  }

  const rowByKeyword = new Map(
    rows.map((row) => [normalizeKeyword(row.keyword), row]),
  );
  await ContentTopicRepository.savePurchase(projectId, buildId, {
    // Labs charges per returned row, Google Ads per call.
    costUsd:
      getKeywordDataProvider(market.locationCode) === "google_ads"
        ? maxCostUsd
        : dataforseoPricing.labs.keywordOverview({
            keywords: rows.map((row) => row.keyword),
            ...market,
          }),
    market,
    now: now.toISOString(),
    // A keyword the provider omits gets a null row, so it is not bought again.
    metrics: keywords.map((keyword) => {
      const row = rowByKeyword.get(keyword);
      return {
        keyword,
        searchVolume: row?.searchVolume ?? null,
        cpc: row?.cpc ?? null,
        competition: row?.competition ?? null,
        keywordDifficulty: row?.keywordDifficulty ?? null,
        intent: normalizeIntent(row?.intent),
        monthlySearches: row?.monthlySearches ?? [],
      };
    }),
  });
  return { outcome: "ok", cursor };
}

/** Groups the next batch with the model; what it leaves out goes to the rules. */
export async function groupBatch(
  job: PurchaseJob,
  after: string | null,
): Promise<PurchaseOutcome> {
  const { projectId, buildId } = job;
  const build = await getRunningBuild(job);
  if (!build) return { outcome: "stopped", cursor: after };
  const { market } = build;
  const [project, stored, topics] = await Promise.all([
    AiVisibilityRepository.getProject(projectId),
    ContentTopicRepository.listKeywords(projectId, market),
    ContentTopicRepository.listTopics(projectId),
  ]);
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const keywords = sortBy(
    stored.filter(
      (k) => (after === null || k.keyword > after) && isGroupable(k, topicById),
    ),
    (k) => k.keyword,
  ).slice(0, GROUPING_BATCH_SIZE);
  const cursor = keywords.at(-1)?.keyword ?? null;
  if (
    !project ||
    cursor === null ||
    build.groupingMode !== "model" ||
    GROUPING_CALL_MAX_USD === null
  ) {
    return { outcome: "done", cursor: after };
  }
  if (passesCap(build, GROUPING_CALL_MAX_USD)) {
    return { outcome: "cap_reached", cursor: after };
  }

  const { offerText } = await loadOfferContext(project, market);
  const result = await groupKeywordsWithModel({
    customer: job.customer,
    projectId,
    offer: offerText,
    topics: sortBy(
      topics.filter((t) => t.status !== "merged"),
      [(t) => t.score, "desc"],
    ).map(({ id, name }) => ({ id, name })),
    keywords: keywords.map(({ id, keyword }) => ({ id, keyword })),
  });
  const newTopics = result.newTopics.map((t) => ({
    ...t,
    id: crypto.randomUUID(),
  }));
  await ContentTopicRepository.saveGrouping(projectId, {
    newTopics,
    placements: [
      ...result.placements,
      ...newTopics.flatMap((t) =>
        t.keywordIds.map((keywordId) => ({ keywordId, topicId: t.id })),
      ),
    ],
    // Without an offer the model cannot judge what is off-offer.
    setAside: offerText.trim()
      ? result.setAside.map((keywordId) => ({
          keywordId,
          reason: "off_offer" as const,
        }))
      : [],
    placement: "model",
    now: new Date().toISOString(),
    purchase: { buildId, costUsd: result.costUsd },
  });
  if (result.costUsd > GROUPING_CALL_MAX_USD) {
    return { outcome: "cap_reached", cursor };
  }
  return {
    outcome: result.error
      ? failureOutcome(job, result.error, "model_failed")
      : "ok",
    cursor,
  };
}
