import type { WorkflowStep } from "cloudflare:workers";
import { groupBy, sortBy } from "remeda";
import { getPromptBrandTallies } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { ContentTopicRepository as repo } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import {
  loadOfferContext,
  selectSearchKeywords,
  staleCompetitors,
} from "@/server/features/content-plan/services/topicBuildPlan";
import {
  findSetAside,
  groupByRules,
  isDecidedTopic,
  keywordStems,
} from "@/server/features/content-plan/services/topicGrouping";
import {
  buyCompetitor,
  buyMetrics,
  groupBatch,
} from "@/server/features/content-plan/services/topicPurchases";
import {
  isRelatedPrompt,
  scoreTopic,
} from "@/server/features/content-plan/services/topicScoring";
import {
  readSearchPages,
  readSearchQueries,
} from "@/server/features/content-plan/services/topicSearchData";
import type {
  Market,
  StoredKeyword,
} from "@/server/features/content-plan/types";
import { AppError, asAppError, describeError } from "@/server/lib/errors";
import { hasDataforseoAccess } from "@/server/lib/provider-access";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP, SINGLE_ATTEMPT } from "@/server/workflows/stepConfigs";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { isLabsLocationCode } from "@/shared/keyword-locations";
import { TOPIC_BUILD_PARTIAL_REASONS } from "@/types/schemas/contentPlan";

const DAY_MS = 86_400_000;
const AI_WINDOW_DAYS = 28;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Window = { from: string; to: string };
type Purchase = Awaited<ReturnType<typeof buyMetrics>>;

/**
 * Collects keywords, buys what is missing within the cap, then groups and
 * scores topics. A failed source or purchase ends the build as partial. Data
 * stays in the database: steps return only cursors, outcomes and short lists.
 */
export async function runTopicBuildJob(
  {
    projectId,
    organizationId,
    customer,
    buildId,
  }: Pick<GrowthJobParams, "projectId" | "organizationId" | "customer"> & {
    buildId: string;
  },
  step: WorkflowStep,
): Promise<void> {
  try {
    const build = await pgStep(step, "start", FREE_STEP, () =>
      startBuild(projectId, buildId),
    );
    if (!build) return;
    const { market, window } = build;
    const job = {
      projectId,
      organizationId,
      customer: { ...customer, projectId },
      buildId,
    };
    const outcomes: Purchase["outcome"][] = [];
    const canBuy = () =>
      !outcomes.some(
        (o) => o === "cap_reached" || o === "credits" || o === "stopped",
      );

    let searchRead = false;
    try {
      const { state } = await pgStep(step, "collect-search", FREE_STEP, () =>
        collectSearch(projectId, market, window),
      );
      searchRead = state === "ok";
      if (state === "failed") outcomes.push("source_failed");
    } catch (error) {
      console.warn(
        "content_plan.search_failed",
        projectId,
        buildId,
        describeError(error),
      );
      outcomes.push("source_failed");
    }
    await pgStep(step, "collect-stored", FREE_STEP, () =>
      collectStored(projectId, market),
    );

    for (const [i, domain] of build.competitors.entries()) {
      if (!canBuy()) break;
      const { outcome } = await pgStep(
        step,
        `competitor-${i}`,
        SINGLE_ATTEMPT,
        () => buyCompetitor(job, domain),
      );
      outcomes.push(outcome);
    }
    let cursor: string | null = null;
    for (let i = 0; build.dataAccess && canBuy(); i++) {
      const after = cursor;
      const result: Purchase = await pgStep(
        step,
        `metrics-${i}`,
        SINGLE_ATTEMPT,
        () => buyMetrics(job, after),
      );
      outcomes.push(result.outcome);
      if (result.outcome === "done") break;
      // A failed batch stays without data; the next one still runs.
      cursor = result.cursor;
    }

    await pgStep(step, "set-aside", FREE_STEP, () =>
      setAside(projectId, market),
    );
    cursor = null;
    for (let i = 0; build.groupingMode === "model" && canBuy(); i++) {
      const after = cursor;
      const result: Purchase = await pgStep(
        step,
        `group-${i}`,
        SINGLE_ATTEMPT,
        () => groupBatch(job, after),
      );
      outcomes.push(result.outcome);
      // After a failed call the rules group the rest.
      if (result.outcome !== "ok") break;
      cursor = result.cursor;
    }
    await pgStep(step, "group-rules", FREE_STEP, () =>
      groupRest(projectId, market),
    );
    await pgStep(step, "match-score-save", FREE_STEP, () =>
      scoreTopics(projectId, market, window, searchRead),
    );

    await pgStep(step, "complete", FREE_STEP, async () => {
      // The reasons are listed by priority.
      const partialReason =
        TOPIC_BUILD_PARTIAL_REASONS.find((r) => outcomes.includes(r)) ?? null;
      await repo.finishBuild(projectId, buildId, {
        status: partialReason ? "partial" : "completed",
        partialReason,
        error: null,
        keywordCount: (await repo.listKeywords(projectId, market)).length,
        completedAt: new Date().toISOString(),
      });
      return null;
    });
  } catch (error) {
    const code = asAppError(error)?.code ?? "INTERNAL_ERROR";
    await pgStep(step, "fail", FREE_STEP, async () => {
      await repo.finishBuild(projectId, buildId, {
        status: "interrupted",
        partialReason: null,
        error: code,
        keywordCount: null,
        completedAt: new Date().toISOString(),
      });
      return null;
    });
    throw error;
  }
}

async function startBuild(projectId: string, buildId: string) {
  // The second read covers a retry after the build was already marked.
  const build =
    (await repo.markBuildRunning(projectId, buildId)) ??
    (await repo.getBuild(projectId, buildId));
  if (build?.status !== "running") return null;
  const { locationCode, languageCode, searchFrom, searchTo } = build;
  if (!searchFrom || !searchTo) throw new AppError("INTERNAL_ERROR");
  const market = { locationCode, languageCode };
  const dataAccess = await hasDataforseoAccess();
  return {
    market,
    window: { from: searchFrom, to: searchTo },
    dataAccess,
    competitors:
      dataAccess && isLabsLocationCode(locationCode)
        ? await staleCompetitors(projectId, market)
        : [],
    groupingMode: build.groupingMode,
  };
}

/** Both reads come before any write, so a failed read keeps the stored values. */
async function collectSearch(
  projectId: string,
  market: Market,
  window: Window,
) {
  const search = await readSearchQueries(projectId, window);
  if (search.state !== "ok") return { state: search.state };
  const [stored, sources] = await Promise.all([
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
  ]);
  // The same selection as planTopicBuild, which set the cap.
  const known = new Set(stored.map((k) => k.keyword));
  const added = new Set(selectSearchKeywords(stored, sources, search.rows));
  const queries = search.rows.filter(
    ({ keyword }) => known.has(keyword) || added.has(keyword),
  );
  const pages = await readSearchPages(
    projectId,
    window,
    new Set(queries.map((q) => q.keyword)),
  );
  const now = new Date().toISOString();
  await repo.addKeywords(
    projectId,
    queries.map(({ keyword }) => ({
      keyword,
      source: "search_console",
      detail: "",
      position: null,
    })),
    now,
  );
  await repo.saveSearchData(projectId, { ...window, now, queries, pages });
  return { state: search.state };
}

async function loadOffer(projectId: string, market: Market) {
  const project = await AiVisibilityRepository.getProject(projectId);
  if (!project) throw new AppError("NOT_FOUND");
  return loadOfferContext(project, market);
}

async function collectStored(projectId: string, market: Market) {
  const offer = await loadOffer(projectId, market);
  await repo.addKeywords(
    projectId,
    [...offer.savedKeywords, ...offer.researchKeywords].map((keyword) => ({
      keyword,
      source: "saved",
      detail: "",
      position: null,
    })),
    new Date().toISOString(),
  );
  return null;
}

/** The offer's stems plus those of the project's own Search Console queries. */
function withOwnQueries(vocabulary: Set<string>, keywords: StoredKeyword[]) {
  return new Set([
    ...vocabulary,
    ...keywords
      .filter((k) => k.searchImpressions !== null)
      .flatMap((k) => keywordStems(k.keyword)),
  ]);
}

async function setAside(projectId: string, market: Market) {
  const [offer, topics, keywords, sources] = await Promise.all([
    loadOffer(projectId, market),
    repo.listTopics(projectId),
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
  ]);
  const found = findSetAside({
    keywords,
    sourcesByKeyword: new Map(
      Object.entries(groupBy(sources, (s) => s.keywordId)),
    ),
    topicById: new Map(topics.map((t) => [t.id, t])),
    ownBrandNames: offer.ownBrandNames,
    competitorBrandNames: offer.competitorBrandNames,
    vocabulary: withOwnQueries(offer.vocabulary, keywords),
  });
  await repo.saveGrouping(projectId, {
    newTopics: [],
    placements: [],
    setAside: found,
    placement: "rule",
    now: new Date().toISOString(),
  });
  return null;
}

async function groupRest(projectId: string, market: Market) {
  const [topics, keywords, pages] = await Promise.all([
    repo.listTopics(projectId),
    repo.listKeywords(projectId, market),
    repo.listPages(projectId),
  ]);
  const bestPages = new Map(
    sortBy(
      pages.filter((p) => p.impressions > 0),
      (p) => p.impressions,
      [(p) => p.urlKey, "desc"],
    ).map((p) => [p.keywordId, p.urlKey]),
  );
  const { newTopics, placements } = groupByRules({
    topics,
    keywords,
    bestPageOf: (keywordId) => bestPages.get(keywordId) ?? null,
    newId: () => crypto.randomUUID(),
  });
  await repo.saveGrouping(projectId, {
    newTopics,
    placements,
    setAside: [],
    placement: "rule",
    now: new Date().toISOString(),
  });
  return null;
}

/** Scores the undecided topics that have keywords. */
async function scoreTopics(
  projectId: string,
  market: Market,
  window: Window,
  searchRead: boolean,
) {
  const [offer, topics, keywords, sources, pages] = await Promise.all([
    loadOffer(projectId, market),
    repo.listTopics(projectId),
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
    repo.listPages(projectId),
  ]);
  const promptGaps = await loadPromptGaps(projectId, offer.prompts);
  const vocabulary = withOwnQueries(offer.vocabulary, keywords);
  const keywordsByTopic = groupBy(keywords, (k) => k.topicId ?? undefined);
  const sourcesByKeyword = groupBy(sources, (s) => s.keywordId);
  const pagesByKeyword = groupBy(pages, (p) => p.keywordId);
  // After a failed read the values of an earlier period remain.
  const searched = keywords.find((k) => k.searchFrom && k.searchTo);
  const from = searched?.searchFrom ?? window.from;
  const to = searched?.searchTo ?? window.to;
  const searchDays = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;

  const rows = topics.flatMap((topic) => {
    const topicKeywords = keywordsByTopic[topic.id];
    if (isDecidedTopic(topic) || !topicKeywords) return [];
    return [
      scoreTopic({
        topic,
        keywords: topicKeywords,
        sources: topicKeywords.flatMap((k) => sourcesByKeyword[k.id] ?? []),
        pages: topicKeywords.flatMap((k) => pagesByKeyword[k.id] ?? []),
        searchDays,
        hasSearchData: searchRead || searched !== undefined,
        vocabulary,
        promptGaps,
      }),
    ];
  });
  await repo.saveScores(projectId, rows, new Date().toISOString());
  return null;
}

/**
 * The best competitor's mention rate minus the own rate, averaged over the
 * related prompts. A prompt without both rates is unknown, not 0.
 */
async function loadPromptGaps(
  projectId: string,
  prompts: { id: string; text: string }[],
) {
  const now = Date.now();
  const tallies = await getPromptBrandTallies({
    projectId,
    ...aiDayWindow(day(now - (AI_WINDOW_DAYS - 1) * DAY_MS), day(now)),
  });
  const byPrompt = groupBy(
    tallies.filter((t) => t.answered > 0),
    (t) => t.promptId,
  );
  const gaps = prompts.flatMap((prompt) => {
    const rows = byPrompt[prompt.id] ?? [];
    // Two own rows exist only after the project's domain changed.
    const [own] = sortBy(
      rows.filter((t) => t.own),
      [(t) => t.answered, "desc"],
      (t) => t.domain,
    );
    const rivals = rows.filter((t) => !t.own);
    if (!own || rivals.length === 0) return [];
    const leader = Math.max(...rivals.map((t) => t.mentions / t.answered));
    const gap = Math.max(0, leader - own.mentions / own.answered);
    return [{ stems: keywordStems(prompt.text), gap }];
  });
  return (mainStems: string[]): number | null => {
    const related = gaps.filter((g) => isRelatedPrompt(mainStems, g.stems));
    return related.length > 0
      ? related.reduce((sum, g) => sum + g.gap, 0) / related.length
      : null;
  };
}
