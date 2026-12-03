// The sources of a growth analysis: one failure-tolerant reader each. The five
// input-only readers give no candidates, because the sync imports their findings.
import { sortBy } from "remeda";
import { BrandAnalysisRepository } from "@/server/features/brand-analysis/repositories/BrandAnalysisRepository";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { CitedPageRepository } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { isLive } from "@/server/features/growth-actions/services/contentFindings";
import { newestPerHost } from "@/server/features/growth-actions/services/importFindings";
import {
  topicActionKey,
  topicCandidate,
} from "@/server/features/growth-actions/services/topicFindings";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";
import { describeError } from "@/server/lib/errors";
import type {
  AnalysisInput,
  AnalysisSource,
} from "@/types/schemas/growthAnalysis";
import {
  ANALYSIS_WINDOW_DAYS,
  DAY_MS,
  type CollectContext,
  type Collected,
} from "./signalCandidate";

const MAX_CANDIDATES = 25;
// Newest first; enough to look past checks that are running or failed.
const RECENT_CHECKS = 20;

/** What each source is called and what it would add while it is missing. */
export const ANALYSIS_SOURCE_INFO: Record<
  AnalysisSource,
  { label: string; adds: string }
> = {
  ai_visibility: {
    label: "AI visibility",
    adds: "Prompts where competitors appear and your brand does not, and drops in visibility.",
  },
  search_console: {
    label: "Search Console",
    adds: "Pages close to the top results, and pages that lose clicks or positions.",
  },
  analytics: {
    label: "Google Analytics",
    adds: "Which pages bring key events, so that they rank higher.",
  },
  rank_tracking: {
    label: "Rank tracking",
    adds: "Keywords that lost positions.",
  },
  audit: {
    label: "Site audit",
    adds: "Technical problems and the pages they affect.",
  },
  readiness: {
    label: "AI readiness",
    adds: "Pages that AI assistants have trouble reading.",
  },
  schema: {
    label: "Schema markup",
    adds: "Missing or invalid structured data.",
  },
  indexing: {
    label: "Indexing",
    adds: "Published pages that search engines have not indexed.",
  },
  cited_pages: {
    label: "Cited pages",
    adds: "Pages cited in AI answers that name a competitor and omit your brand.",
  },
  brand_analysis: {
    label: "Brand analysis",
    adds: "Wrong statements about your brand in AI answers.",
  },
  bot_traffic: {
    label: "AI bot traffic",
    adds: "Pages where AI bots meet errors.",
  },
  content_topics: {
    label: "Content topics",
    adds: "Content topics with search demand.",
  },
};

// These readers come with the tools that start an analysis.
const notReadYet = (source: AnalysisSource) => async () =>
  inputOnly(source, "missing", null);

const READERS: Record<
  AnalysisSource,
  (projectId: string, ctx: CollectContext) => Promise<Collected>
> = {
  ai_visibility: notReadYet("ai_visibility"),
  search_console: notReadYet("search_console"),
  analytics: notReadYet("analytics"),
  rank_tracking: notReadYet("rank_tracking"),
  audit: readAudit,
  readiness: notReadYet("readiness"),
  schema: readSchema,
  indexing: readIndexing,
  cited_pages: readCitedPages,
  brand_analysis: readBrandAnalysis,
  bot_traffic: notReadYet("bot_traffic"),
  content_topics: readContentTopics,
};

/** Never throws: a source that cannot be read is `failed` and judges nothing. */
export async function collectSource(
  projectId: string,
  source: AnalysisSource,
  ctx: CollectContext,
): Promise<Collected> {
  try {
    return await READERS[source](projectId, ctx);
  } catch (error) {
    console.error(
      "growth_analysis.collect_failed",
      projectId,
      source,
      describeError(error),
    );
    return inputOnly(source, "failed", null);
  }
}

/** Days are UTC; a source without a window has only the day of its newest data. */
function inputOnly(
  source: AnalysisSource,
  status: AnalysisInput["status"],
  rowCount: number | null,
  days: { from?: string; to?: string | null } = {},
): Collected {
  return {
    input: {
      source,
      status,
      rowCount,
      fromDate: days.from?.slice(0, 10) ?? null,
      toDate: days.to?.slice(0, 10) ?? null,
    },
    candidates: [],
    reported: [],
    judged: [],
  };
}

const usedOrEmpty = (rowCount: number) => (rowCount > 0 ? "used" : "empty");

async function readAudit(projectId: string): Promise<Collected> {
  const audits = newestPerHost(
    await GrowthActionImportRepository.listCompletedAudits(projectId),
  );
  if (audits.length === 0) return inputOnly("audit", "missing", null);
  const issues = await GrowthActionImportRepository.getIssueCounts(
    projectId,
    audits.map((audit) => audit.id),
  );
  return inputOnly("audit", usedOrEmpty(issues.length), issues.length, {
    to: audits[0].completedAt,
  });
}

async function readSchema(projectId: string): Promise<Collected> {
  const [checks, recommendations] = await Promise.all([
    SchemaMarkupRepository.listChecks(projectId, { limit: RECENT_CHECKS }),
    SchemaMarkupRepository.listRecommendations(projectId),
  ]);
  const newest = checks.find((check) => check.status === "completed");
  if (!newest) return inputOnly("schema", "missing", null);
  const open = recommendations.filter((row) => row.stage !== "resolved").length;
  return inputOnly("schema", usedOrEmpty(open), open, {
    to: newest.completedAt,
  });
}

async function readIndexing(projectId: string): Promise<Collected> {
  const items = await ContentRepository.listForRules(projectId);
  const checked = items.filter(
    (item) => isLive(item.status) && item.indexState !== null,
  ).length;
  return checked > 0
    ? inputOnly("indexing", "used", checked)
    : inputOnly("indexing", "missing", null);
}

async function readCitedPages(projectId: string): Promise<Collected> {
  const pages = await CitedPageRepository.listPages(projectId);
  const tried = pages.filter((page) => page.checkStatus !== "unchecked");
  if (tried.length === 0) return inputOnly("cited_pages", "missing", null);
  const checked = tried.filter((page) => page.checkStatus === "checked");
  return inputOnly("cited_pages", usedOrEmpty(checked.length), checked.length, {
    to: sortBy(checked, (page) => page.checkedAt ?? "").at(-1)?.checkedAt,
  });
}

/** The run the import reads, while its window ends in the analysis window. */
async function readBrandAnalysis(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const runs = await BrandAnalysisRepository.listRuns(projectId);
  const run = runs.find(
    (row) => row.status === "completed" && row.consistencyAudited !== false,
  );
  const since = Date.parse(ctx.now) - ANALYSIS_WINDOW_DAYS * DAY_MS;
  if (!run || Date.parse(run.windowEnd) < since) {
    return inputOnly("brand_analysis", "missing", null);
  }
  const { length } = await BrandAnalysisRepository.listStatements(
    projectId,
    run.id,
  );
  return inputOnly("brand_analysis", usedOrEmpty(length), length, {
    from: run.windowStart,
    // The window's end is exclusive.
    to: new Date(Date.parse(run.windowEnd) - 1).toISOString(),
  });
}

/**
 * Topics worth an action. The import judges accepted topics and live articles;
 * this reader only proposes active topics and withdraws such a proposal, which
 * the import never does.
 */
async function readContentTopics(projectId: string): Promise<Collected> {
  const [topics, build, actions, sources] = await Promise.all([
    ContentTopicRepository.listTopics(projectId),
    ContentTopicRepository.getLatestBuild(projectId),
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
  ]);
  if (!build && topics.length === 0) {
    return inputOnly("content_topics", "missing", null);
  }

  const actionById = new Map(actions.map((row) => [row.id, row]));
  const actionByKey = new Map(actions.map((row) => [row.dedupeKey, row]));
  const sourceByKey = new Map(sources.map((row) => [row.sourceKey, row]));
  const offered: { id: string; score: number; dedupeKey: string }[] = [];
  const reported: string[] = [];
  for (const topic of topics) {
    const sourceKey = `topic:${topic.id}`;
    if (topic.status === "accepted") reported.push(sourceKey);
    if (
      topic.status !== "active" ||
      topic.recommendation === "skip" ||
      topic.reasonKey === "not_scored"
    ) {
      continue;
    }
    const own = topicActionKey(topic);
    const source = sourceByKey.get(sourceKey);
    // As in the import: sources are never moved, so the stored one decides.
    const owner =
      actionById.get(source?.actionId ?? topic.actionId ?? "") ??
      actionByKey.get(own.dedupeKey);
    const undecided =
      !owner ||
      owner.status === "proposed" ||
      owner.status === "no_longer_applies";
    // The topic now needs another kind of action, or one for another page.
    if (
      owner &&
      undecided &&
      owner.dedupeKey !== own.dedupeKey &&
      (owner.type === "optimize" || own.type === "optimize")
    ) {
      continue;
    }
    reported.push(sourceKey);
    // A decided action is the user's, a resolved source the import's.
    if (undecided && source?.state !== "resolved") {
      offered.push({
        id: topic.id,
        score: topic.score,
        dedupeKey: owner?.dedupeKey ?? own.dedupeKey,
      });
    }
  }

  const top = sortBy(
    offered,
    [(row) => row.score, "desc"],
    (row) => row.id,
  ).slice(0, MAX_CANDIDATES);
  const details = new Map(
    (top.length > 0
      ? await ContentPlanRepository.listActionTopics(
          projectId,
          top.map((row) => row.id),
        )
      : []
    ).map((topic) => [topic.id, topic]),
  );
  const building = build?.status === "queued" || build?.status === "running";
  return {
    ...inputOnly(
      "content_topics",
      usedOrEmpty(reported.length),
      reported.length,
      { to: build?.completedAt },
    ),
    candidates: top.flatMap(({ id, dedupeKey }) => {
      const topic = details.get(id);
      if (!topic) return [];
      return topicCandidate({
        projectId,
        topic,
        type: topicActionKey(topic).type,
        dedupeKey,
        state: "open",
        // As in the import: a rescore is no news.
        seenAt: topic.createdAt,
      });
    }),
    reported,
    // The whole list was read, but a running build is still changing it.
    judged: building ? [] : ["topic:"],
  };
}
