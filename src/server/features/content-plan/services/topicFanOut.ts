import {
  hasFanOutQuery,
  listTopFanOutKeys,
} from "@/server/features/ai-visibility/repositories/aiFanOutRepository";
import { ContentTopicRepository as repo } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import {
  bestPages,
  groupByRules,
  type GroupableKeyword,
} from "@/server/features/content-plan/services/topicGrouping";
import type {
  Market,
  StoredKeyword,
  StoredSource,
} from "@/server/features/content-plan/types";
import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import { isAdsKeyword } from "@/server/lib/dataforseo/google-ads";
import { AppError } from "@/server/lib/errors";

/** Fan-out keywords a project holds before builds stop collecting more. */
const MAX_FAN_OUT_KEYWORDS = 500;
const FAN_OUT_DAYS = 90;
const FAN_OUT_READ_LIMIT = 1000;
const DAY_MS = 86_400_000;

/** The project's most repeated fan-out queries of the last 90 days, best first. */
export function readFanOutKeys(
  projectId: string,
  locationCode: number,
): Promise<string[]> {
  return listTopFanOutKeys(projectId, {
    locationCode,
    since: new Date(Date.now() - FAN_OUT_DAYS * DAY_MS).toISOString(),
    limit: FAN_OUT_READ_LIMIT,
  });
}

/**
 * The fan-out queries a build collects: valid for Ads, not collected yet, and
 * only until the project holds 500. The 2,000 limit does not count them.
 */
export function selectFanOutKeywords(
  stored: Pick<StoredKeyword, "id" | "keyword">[],
  sources: Pick<StoredSource, "keywordId" | "source">[],
  ranked: string[],
): string[] {
  const held = new Set(
    sources.filter((s) => s.source === "fan_out").map((s) => s.keywordId),
  );
  const heldKeywords = new Set(
    stored.filter((k) => held.has(k.id)).map((k) => k.keyword),
  );
  return ranked
    .filter((k) => isAdsKeyword(k) && !heldKeywords.has(k))
    .slice(0, Math.max(0, MAX_FAN_OUT_KEYWORDS - held.size));
}

/**
 * Puts a collected query in the plan as a user-placed keyword with the source
 * fan_out. It joins a matching open topic or opens one; a keyword that already
 * has a topic stays there. `rescore` tells the caller the topic changed.
 */
export async function placeFanOutQuery(
  projectId: string,
  market: Market,
  query: string,
): Promise<{ topicId: string; alreadyAdded: boolean; rescore: boolean }> {
  const keyword = normalizeKeyword(query);
  if (!(await hasFanOutQuery(projectId, keyword)))
    throw new AppError(
      "NOT_FOUND",
      "This query was not collected for this project.",
    );
  const [topics, keywords, sources, pages] = await Promise.all([
    repo.listTopics(projectId),
    repo.listKeywords(projectId, market),
    repo.listSources(projectId),
    repo.listPages(projectId),
  ]);
  const stored = keywords.find((k) => k.keyword === keyword) ?? null;
  if (
    stored?.topicId &&
    sources.some((s) => s.keywordId === stored.id && s.source === "fan_out")
  )
    return { topicId: stored.topicId, alreadyAdded: true, rescore: false };

  const now = new Date().toISOString();
  if (stored?.topicId) {
    const { topicId, added } = await repo.addFanOutKeyword(projectId, {
      keyword,
      stored,
      topicId: stored.topicId,
      newTopic: null,
      now,
    });
    return { topicId, alreadyAdded: !added, rescore: false };
  }

  // Only open topics can take the keyword, and their keywords do not move.
  const open = topics.filter(
    (t) => t.status === "active" || t.status === "accepted",
  );
  const openIds = new Set(open.map((t) => t.id));
  const anchors: GroupableKeyword[] = keywords
    .filter(
      (k) => k.topicId && openIds.has(k.topicId) && k.setAsideReason === null,
    )
    .map((k) => ({ ...k, placement: "user" }));
  const target: GroupableKeyword = {
    id: stored?.id ?? crypto.randomUUID(),
    keyword,
    topicId: null,
    isMain: false,
    placement: "rule",
    setAsideReason: null,
    searchVolume: stored?.searchVolume ?? null,
    searchImpressions: stored?.searchImpressions ?? null,
    intent: stored?.intent ?? "unknown",
  };
  const bestPageById = bestPages(pages);
  const { newTopics, placements } = groupByRules({
    topics: open,
    keywords: [...anchors, target],
    bestPageOf: (keywordId) => bestPageById.get(keywordId) ?? null,
    newId: () => crypto.randomUUID(),
  });
  const placed = placements[0];
  if (!placed) throw new AppError("INTERNAL_ERROR");
  const { topicId, added } = await repo.addFanOutKeyword(projectId, {
    keyword,
    stored,
    topicId: placed.topicId,
    newTopic: newTopics[0] ?? null,
    now,
  });
  return { topicId, alreadyAdded: !added, rescore: added };
}
