import type {
  contentKeywordPages,
  contentKeywordSources,
  contentPlanItems,
  contentTopicKeywords,
  contentTopics,
} from "@/db/schema";
import type { KeywordIntent, MonthlySearch } from "@/types/keywords";
import type { ContentItemStatus } from "@/types/schemas/content";
import type {
  KeywordSource,
  TopicBuildEstimate,
  TopicRecommendation,
} from "@/types/schemas/contentPlan";
import type { GrowthActionStatus } from "@/types/schemas/growthActions";

export type Market = TopicBuildEstimate["market"];

export type StoredTopic = typeof contentTopics.$inferSelect;

/** A keyword with its `keyword_metrics` values for one market. */
export type StoredKeyword = typeof contentTopicKeywords.$inferSelect & {
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: KeywordIntent;
  /** ISO time; null when there is no metrics row. */
  metricsFetchedAt: string | null;
};

export type StoredSource = typeof contentKeywordSources.$inferSelect;
export type StoredPage = typeof contentKeywordPages.$inferSelect;

export type MetricInput = {
  keyword: string;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  keywordDifficulty: number | null;
  intent: KeywordIntent;
  monthlySearches: MonthlySearch[];
};

export type KeywordSourceInput = {
  keyword: string;
  source: KeywordSource;
  detail: string;
  position: number | null;
};

/** Search Console values of one normalized query. */
export type SearchQuery = {
  keyword: string;
  clicks: number;
  impressions: number;
  position: number;
};

/** The same per own page. */
export type SearchPage = SearchQuery & { urlKey: string; url: string };

/** What a build recomputes for an undecided topic. */
export type TopicScoreRow = Pick<
  StoredTopic,
  | "id"
  | "intent"
  | "recommendation"
  | "reasonKey"
  | "targetUrl"
  | "targetUrlKey"
  | "score"
  | "factorDemand"
  | "factorDifficulty"
  | "factorCompetitorGap"
  | "factorFit"
  | "factorAiVisibility"
  | "factorConfidence"
> & { mainKeywordId: string | null };

/** A topic with what its action shows. */
export type ActionTopic = StoredTopic & { mainKeyword: string | null };

/** A plan item with its topic, action and article joined in. */
export type StoredPlanItem = typeof contentPlanItems.$inferSelect & {
  topic: string;
  score: number;
  recommendation: TopicRecommendation;
  targetUrl: string | null;
  actionId: string | null;
  actionStatus: GrowthActionStatus | null;
  contentItemId: string | null;
  itemStatus: ContentItemStatus | null;
  publicationUrl: string | null;
  publishedAt: string | null;
};

export type PlanItemRef = { planItemId: string } | { topicId: string };
