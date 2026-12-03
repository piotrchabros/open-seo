import { groupBy, sortBy } from "remeda";
import { getPromptBrandTallies } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { ContentTopicRepository as repo } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import {
  loadOfferContext,
  selectSearchKeywords,
} from "@/server/features/content-plan/services/topicBuildPlan";
import {
  isDecidedTopic,
  keywordStems,
} from "@/server/features/content-plan/services/topicGrouping";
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
import { isExpectedGrantFailure } from "@/server/features/gsc/services/GscService";
import { AppError } from "@/server/lib/errors";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";

const DAY_MS = 86_400_000;
const AI_WINDOW_DAYS = 28;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Window = { from: string; to: string };

/**
 * Both reads come before any write, so a failed read keeps the stored values.
 * Without `addKeywords` only the stored keywords get values; none is added.
 */
export async function collectSearch(
  projectId: string,
  market: Market,
  window: Window,
  addKeywords: boolean,
): Promise<{ state: "ok" | "not_connected" | "failed" }> {
  const search = await readSearchQueries(projectId, window);
  if (search.state !== "ok") return { state: search.state };
  const [stored, sources] = await Promise.all([
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
  ]);
  // The same selection as planTopicBuild, which set the cap.
  const known = new Set(stored.map((k) => k.keyword));
  const added = new Set(
    addKeywords ? selectSearchKeywords(stored, sources, search.rows) : [],
  );
  const queries = search.rows.filter(
    ({ keyword }) => known.has(keyword) || added.has(keyword),
  );
  let pages;
  try {
    pages = await readSearchPages(
      projectId,
      window,
      new Set(queries.map((q) => q.keyword)),
    );
  } catch (error) {
    if (isExpectedGrantFailure(error)) return { state: "failed" };
    throw error;
  }
  const now = new Date().toISOString();
  // A stored keyword also gets its dated Search Console source here.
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

export async function loadOffer(projectId: string, market: Market) {
  const project = await AiVisibilityRepository.getProject(projectId);
  if (!project) throw new AppError("NOT_FOUND");
  return loadOfferContext(project, market);
}

/** The offer's stems plus those of the project's own Search Console queries. */
export function withOwnQueries(
  vocabulary: Set<string>,
  keywords: StoredKeyword[],
) {
  return new Set([
    ...vocabulary,
    ...keywords
      .filter((k) => k.searchImpressions !== null)
      .flatMap((k) => keywordStems(k.keyword)),
  ]);
}

/**
 * Scores the undecided topics that have keywords. With `topicIds` it scores
 * exactly those topics, decided or not, except merged ones.
 */
export async function scoreTopics(input: {
  projectId: string;
  market: Market;
  window: Window;
  searchRead: boolean;
  topicIds?: ReadonlySet<string>;
}): Promise<null> {
  const { projectId, market, window, searchRead, topicIds } = input;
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
    const skipped = topicIds
      ? !topicIds.has(topic.id) || topic.status === "merged"
      : isDecidedTopic(topic);
    if (skipped || !topicKeywords) return [];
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
  await repo.saveScores(
    projectId,
    rows,
    new Date().toISOString(),
    topicIds !== undefined,
  );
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
