import type { WorkflowStep } from "cloudflare:workers";
import { groupBy } from "remeda";
import { ContentTopicRepository as repo } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { refillCalendar } from "@/server/features/content-plan/services/planRefill";
import { staleCompetitors } from "@/server/features/content-plan/services/topicBuildPlan";
import {
  readFanOutKeys,
  selectFanOutKeywords,
} from "@/server/features/content-plan/services/topicFanOut";
import {
  collectSearch,
  loadOffer,
  scoreTopics,
  withOwnQueries,
} from "@/server/features/content-plan/services/topicFreeSteps";
import {
  bestPages,
  findSetAside,
  groupByRules,
} from "@/server/features/content-plan/services/topicGrouping";
import {
  buyCompetitor,
  buyMetrics,
  groupBatch,
} from "@/server/features/content-plan/services/topicPurchases";
import type { Market } from "@/server/features/content-plan/types";
import { AppError, asAppError, describeError } from "@/server/lib/errors";
import { hasDataforseoAccess } from "@/server/lib/provider-access";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP, SINGLE_ATTEMPT } from "@/server/workflows/stepConfigs";
import { isLabsLocationCode } from "@/shared/keyword-locations";
import { TOPIC_BUILD_PARTIAL_REASONS } from "@/types/schemas/contentPlan";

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
        collectSearch(projectId, market, window, true),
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
      scoreTopics({ projectId, market, window, searchRead }),
    );
    await pgStep(step, "refill-calendar", FREE_STEP, async () => {
      await refillCalendar(projectId);
      return null;
    });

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

const storedInput = (source: "saved" | "fan_out") => (keyword: string) => ({
  keyword,
  source,
  detail: "",
  position: null,
});

async function collectStored(projectId: string, market: Market) {
  const [offer, keywords, sources, fanOutKeys] = await Promise.all([
    loadOffer(projectId, market),
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
    readFanOutKeys(projectId, market.locationCode),
  ]);
  await repo.addKeywords(
    projectId,
    [
      ...[...offer.savedKeywords, ...offer.researchKeywords].map(
        storedInput("saved"),
      ),
      ...selectFanOutKeywords(keywords, sources, fanOutKeys).map(
        storedInput("fan_out"),
      ),
    ],
    new Date().toISOString(),
  );
  return null;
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
  const bestPageById = bestPages(pages);
  const { newTopics, placements } = groupByRules({
    topics,
    keywords,
    bestPageOf: (keywordId) => bestPageById.get(keywordId) ?? null,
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
