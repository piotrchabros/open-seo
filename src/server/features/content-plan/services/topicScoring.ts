import { groupBy, sortBy, sumBy } from "remeda";
import { keywordStems } from "@/server/features/content-plan/services/topicGrouping";
import type {
  StoredKeyword,
  StoredPage,
  StoredSource,
  StoredTopic,
  TopicScoreRow,
} from "@/server/features/content-plan/types";

const NEUTRAL = 0.5;
const SMALL_SAMPLE_IMPRESSIONS = 100;

type ScoringInput = {
  topic: Pick<StoredTopic, "id">;
  keywords: StoredKeyword[];
  sources: StoredSource[];
  pages: StoredPage[];
  /** Days covered by the Search Console numbers. */
  searchDays: number;
  /** False when the Search Console read failed or is not connected. */
  hasSearchData: boolean;
  /** Stems of the offer: context, research keywords, prompts and queries. */
  vocabulary: Set<string>;
  /** Mean of leader rate minus own rate over related prompts; null if none. */
  promptGaps: (mainKeywordStems: string[]) => number | null;
};

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const positionScore = (p: number) => clamp(1 - (p - 1) / 20);
const meanOrNull = (values: number[]) =>
  values.length > 0 ? sumBy(values, (v) => v) / values.length : null;

/** A prompt is related when most stems of the main keyword occur in it. */
export function isRelatedPrompt(
  mainKeywordStems: string[],
  promptStems: string[],
): boolean {
  if (mainKeywordStems.length === 0) return false;
  const prompt = new Set(promptStems);
  const shared = mainKeywordStems.filter((s) => prompt.has(s)).length;
  return shared / mainKeywordStems.length >= 0.6;
}

/** Keywords that two or more own pages receive impressions for. */
export function cannibalizedKeywords(
  pages: StoredPage[],
): Map<string, StoredPage[]> {
  const byKeyword = groupBy(
    pages.filter((p) => p.impressions > 0),
    (p) => p.keywordId,
  );
  return new Map(Object.entries(byKeyword).filter(([, v]) => v.length >= 2));
}

/** Own pages of the topic merged by url_key; the one with most impressions. */
function bestOwnPage(pages: StoredPage[]) {
  const byUrl = Object.values(
    groupBy(
      pages.filter((p) => p.impressions > 0),
      (p) => p.urlKey,
    ),
  ).map((rows) => {
    const impressions = sumBy(rows, (r) => r.impressions);
    const weighted = sumBy(rows, (r) => r.position * r.impressions);
    return {
      urlKey: rows[0].urlKey,
      url: rows[0].url,
      impressions,
      position: weighted / impressions,
    };
  });
  return sortBy(byUrl, [(p) => p.impressions, "desc"])[0] ?? null;
}

/**
 * Rule-based recommendation and score of one topic. Pure. A missing factor
 * counts as neutral in the score and lowers confidence; it never zeroes it.
 */
export function scoreTopic(input: ScoringInput): TopicScoreRow {
  const { keywords, hasSearchData } = input;
  const ordered = sortBy(
    keywords,
    [(k) => k.searchVolume ?? -1, "desc"],
    [(k) => k.searchImpressions ?? -1, "desc"],
    (k) => k.keyword,
  );
  const main = ordered[0] ?? null;
  const mainStems = main ? keywordStems(main.keyword) : [];

  const volumes = keywords.flatMap((k) =>
    k.searchVolume === null ? [] : [k.searchVolume],
  );
  // Absence from the top queries is missing data, not 0 impressions.
  const impressions =
    hasSearchData && keywords.some((k) => k.searchImpressions !== null)
      ? sumBy(keywords, (k) => k.searchImpressions ?? 0)
      : null;
  const norm = (n: number) => clamp(Math.log10(1 + n) / 4);
  const demands = [
    volumes.length > 0 ? norm(sumBy(volumes, (v) => v)) : null,
    impressions === null ? null : norm((impressions * 28) / input.searchDays),
  ].filter((d) => d !== null);
  const demand = demands.length > 0 ? Math.max(...demands) : null;

  const difficulty = meanOrNull(
    keywords.flatMap((k) =>
      k.keywordDifficulty === null ? [] : [k.keywordDifficulty / 100],
    ),
  );

  const competitorPositions = input.sources.flatMap((s) =>
    s.source === "competitor" && s.position !== null ? [s.position] : [],
  );
  const ownPositions = keywords.flatMap((k) =>
    k.searchPosition === null ? [] : [k.searchPosition],
  );
  const competitorGap =
    competitorPositions.length === 0
      ? null
      : Math.max(
          0,
          positionScore(Math.min(...competitorPositions)) -
            (ownPositions.length > 0
              ? positionScore(Math.min(...ownPositions))
              : 0),
        );

  const fit =
    input.vocabulary.size === 0 || keywords.length === 0
      ? null
      : keywords.filter((k) =>
          keywordStems(k.keyword).some((s) => input.vocabulary.has(s)),
        ).length / keywords.length;
  const aiVisibility = main ? input.promptGaps(mainStems) : null;
  const aiClamped = aiVisibility === null ? null : clamp(aiVisibility);

  const factors = [demand, difficulty, competitorGap, fit, aiClamped];
  const missing = factors.filter((f) => f === null).length;
  const smallSample =
    impressions !== null && impressions < SMALL_SAMPLE_IMPRESSIONS;
  const confidence = Math.max(
    0.2,
    (1 - 0.2 * missing) * (smallSample ? 0.6 : 1),
  );
  const value =
    0.35 * (demand ?? NEUTRAL) +
    0.15 * (1 - (difficulty ?? NEUTRAL)) +
    0.2 * (competitorGap ?? NEUTRAL) +
    0.15 * (fit ?? NEUTRAL) +
    0.15 * (aiClamped ?? NEUTRAL);

  const page = bestOwnPage(input.pages);
  const cannibalized = cannibalizedKeywords(input.pages).size > 0;
  let recommendation: TopicScoreRow["recommendation"] = "new_page";
  let reasonKey: TopicScoreRow["reasonKey"] = hasSearchData
    ? "no_own_page"
    : "own_pages_unknown";
  if (page) {
    if (page.position <= 3 && !cannibalized) {
      recommendation = "skip";
      reasonKey = "ranks_well";
    } else {
      recommendation = "optimize";
      reasonKey = cannibalized ? "cannibalization" : "own_page";
    }
  }

  return {
    id: input.topic.id,
    intent: main && main.intent !== "unknown" ? main.intent : null,
    recommendation,
    reasonKey,
    targetUrl: page?.url ?? null,
    targetUrlKey: page?.urlKey ?? null,
    score: Math.round(100 * value * (0.6 + 0.4 * confidence)),
    factorDemand: demand,
    factorDifficulty: difficulty,
    factorCompetitorGap: competitorGap,
    factorFit: fit,
    factorAiVisibility: aiClamped,
    factorConfidence: confidence,
    mainKeywordId: main?.id ?? null,
  };
}
