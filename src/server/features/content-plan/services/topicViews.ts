import { groupBy, sortBy, sumBy } from "remeda";
import type {
  StoredKeyword,
  StoredPage,
  StoredSource,
  StoredTopic,
} from "@/server/features/content-plan/types";
import type { contentTopicBuilds } from "@/db/schema";
import type {
  ContentTopicList,
  ContentTopicRow,
  TopicKeywordRow,
} from "@/types/schemas/contentPlan";

type BuildRow = typeof contentTopicBuilds.$inferSelect;

/** Mean of the non-null values; null when there are none. */
function meanOrNull(values: (number | null)[]): number | null {
  const known = values.filter((v) => v !== null);
  return known.length > 0 ? sumBy(known, (v) => v) / known.length : null;
}

/** Sum of the non-null values; null when all are null, never 0. */
function sumOrNull(values: (number | null)[]): number | null {
  const known = values.filter((v) => v !== null);
  return known.length > 0 ? sumBy(known, (v) => v) : null;
}

/** Stored sources, plus `search_volume` when metrics exist (dated by their fetch). */
function keywordSources(keyword: StoredKeyword, sources: StoredSource[]) {
  const rows = sources.map((s) => ({
    source: s.source,
    detail: s.detail,
    position: s.position,
    collectedAt: s.collectedAt,
  }));
  if (keyword.searchVolume !== null && keyword.metricsFetchedAt)
    rows.push({
      source: "search_volume",
      detail: "",
      position: null,
      collectedAt: keyword.metricsFetchedAt,
    });
  return rows;
}

export function toKeywordRow(
  keyword: StoredKeyword,
  sources: StoredSource[],
  pages: StoredPage[],
): TopicKeywordRow {
  return {
    id: keyword.id,
    keyword: keyword.keyword,
    isMain: keyword.isMain,
    placement: keyword.placement,
    volume: keyword.searchVolume,
    difficulty: keyword.keywordDifficulty,
    intent: keyword.intent,
    volumeFetchedAt: keyword.metricsFetchedAt,
    searchClicks: keyword.searchClicks,
    searchImpressions: keyword.searchImpressions,
    searchPosition: keyword.searchPosition,
    searchFrom: keyword.searchFrom,
    searchTo: keyword.searchTo,
    setAsideReason: keyword.setAsideReason,
    sources: keywordSources(keyword, sources),
    pages: sortBy(pages, [(p) => p.impressions, "desc"]).map((p) => ({
      url: p.url,
      clicks: p.clicks,
      impressions: p.impressions,
      position: p.position,
    })),
  };
}

/** One topic with the values of its keywords. Volume and Search Console numbers are never added together. */
export function toTopicRow(
  topic: StoredTopic,
  keywords: StoredKeyword[],
  sources: StoredSource[],
  cannibalized: boolean,
  plan: ContentTopicRow["plan"],
): ContentTopicRow {
  const sourcesByKeyword = groupBy(sources, (s) => s.keywordId);
  const withPosition = keywords.filter(
    (k) => k.searchPosition !== null && k.searchImpressions,
  );
  const impressions = sumBy(withPosition, (k) => k.searchImpressions ?? 0);
  const fetched = keywords.flatMap((k) =>
    k.metricsFetchedAt ? [k.metricsFetchedAt] : [],
  );
  const merged = new Map<string, ContentTopicRow["sources"][number]>();
  for (const keyword of keywords) {
    for (const s of keywordSources(
      keyword,
      sourcesByKeyword[keyword.id] ?? [],
    )) {
      const key = `${s.source}|${s.detail}`;
      const seen = merged.get(key);
      if (!seen || seen.collectedAt < s.collectedAt)
        merged.set(key, {
          source: s.source,
          detail: s.detail,
          collectedAt: s.collectedAt,
        });
    }
  }
  return {
    id: topic.id,
    name: topic.name,
    status: topic.status,
    origin: topic.origin,
    pinned: topic.pinned,
    editedByUser: topic.editedByUser,
    intent: topic.intent,
    recommendation: topic.recommendation,
    reasonKey: topic.reasonKey,
    targetUrl: topic.targetUrl,
    actionId: topic.actionId,
    score: topic.score,
    factors: {
      demand: topic.factorDemand,
      difficulty: topic.factorDifficulty,
      competitorGap: topic.factorCompetitorGap,
      fit: topic.factorFit,
      aiVisibility: topic.factorAiVisibility,
      confidence: topic.factorConfidence,
    },
    mainKeyword: keywords.find((k) => k.isMain)?.keyword ?? null,
    keywordCount: keywords.length,
    volume: sumOrNull(keywords.map((k) => k.searchVolume)),
    keywordsWithoutVolume: keywords.filter((k) => k.searchVolume === null)
      .length,
    volumeFetchedAt: sortBy(fetched, (f) => f).at(-1) ?? null,
    difficulty: meanOrNull(keywords.map((k) => k.keywordDifficulty)),
    searchClicks: sumOrNull(keywords.map((k) => k.searchClicks)),
    searchImpressions: sumOrNull(keywords.map((k) => k.searchImpressions)),
    position:
      impressions > 0
        ? sumBy(
            withPosition,
            (k) => (k.searchPosition ?? 0) * (k.searchImpressions ?? 0),
          ) / impressions
        : null,
    searchFrom: keywords.find((k) => k.searchFrom)?.searchFrom ?? null,
    searchTo: keywords.find((k) => k.searchTo)?.searchTo ?? null,
    sources: [...merged.values()],
    cannibalized,
    plan,
  };
}

export function toBuildView(build: BuildRow | null): ContentTopicList["build"] {
  if (!build) return null;
  return {
    id: build.id,
    status: build.status,
    groupingMode: build.groupingMode,
    keywordCount: build.keywordCount,
    estimatedCostUsd: build.estimatedCostUsd,
    actualCostUsd: build.actualCostUsd,
    partialReason: build.partialReason,
    error: build.error,
    createdAt: build.createdAt,
    completedAt: build.completedAt,
  };
}

type Filters = {
  status?: ContentTopicRow["status"];
  recommendation?: ContentTopicRow["recommendation"];
  intent?: string;
  source?: ContentTopicRow["sources"][number]["source"];
  q?: string;
  sort?: "score" | "volume" | "name";
};

/** Filters and orders topic rows. Merged topics show only when asked for. */
export function filterTopics(
  topics: ContentTopicRow[],
  keywordTexts: Map<string, string[]>,
  filters: Filters,
): ContentTopicRow[] {
  const q = filters.q?.toLowerCase();
  const kept = topics.filter((t) => {
    if (filters.status ? t.status !== filters.status : t.status === "merged")
      return false;
    if (filters.recommendation && t.recommendation !== filters.recommendation)
      return false;
    if (filters.intent && (t.intent ?? "unknown") !== filters.intent)
      return false;
    if (filters.source && !t.sources.some((s) => s.source === filters.source))
      return false;
    return (
      !q ||
      t.name.toLowerCase().includes(q) ||
      (keywordTexts.get(t.id) ?? []).some((k) => k.includes(q))
    );
  });
  if (filters.sort === "name") return sortBy(kept, (t) => t.name.toLowerCase());
  if (filters.sort === "volume")
    return sortBy(kept, [(t) => t.volume ?? -1, "desc"], (t) => t.name);
  return sortBy(kept, [(t) => t.score, "desc"], (t) => t.name);
}
