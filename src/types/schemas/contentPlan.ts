import { z } from "zod";
import type { ErrorCode } from "@/shared/error-codes";
import type { KeywordIntent } from "@/types/keywords";

export const TOPIC_BUILD_STATUSES = [
  "queued",
  "running",
  "completed",
  "partial",
  "interrupted",
] as const;

export const TOPIC_GROUPING_MODES = ["rule", "model"] as const;

export const TOPIC_BUILD_PARTIAL_REASONS = [
  "cap_reached",
  "credits",
  "source_failed",
  "model_failed",
] as const;

export const CONTENT_TOPIC_ORIGINS = ["build", "user", "fan_out"] as const;

export const PLAN_PLACED_BY = ["rule", "user"] as const;

export const PLAN_STATUSES = [
  "planned",
  "writing",
  "ready",
  "published",
  "dropped",
] as const;

export const CONTENT_TOPIC_STATUSES = [
  "active",
  "accepted",
  "rejected",
  "merged",
] as const;

export const TOPIC_RECOMMENDATIONS = ["new_page", "optimize", "skip"] as const;

export const TOPIC_KEYWORD_PLACEMENTS = ["rule", "model", "user"] as const;

export const KEYWORD_SET_ASIDE_REASONS = [
  "competitor_brand",
  "own_brand",
  "off_offer",
  "user",
] as const;

export const KEYWORD_SOURCES = [
  "search_console",
  "search_volume",
  "competitor",
  "saved",
  "fan_out",
  "user",
] as const;

export const KEYWORD_INTENTS = [
  "informational",
  "commercial",
  "transactional",
  "navigational",
  "unknown",
] as const satisfies readonly KeywordIntent[];

export const TOPIC_REASON_KEYS = [
  "not_scored",
  "ranks_well",
  "own_page",
  "cannibalization",
  "no_own_page",
  "own_pages_unknown",
] as const;

export const TOPIC_MISSING = [
  "search_console",
  "keyword_data",
  "competitors",
  "model",
] as const;

export type TopicBuildStatus = (typeof TOPIC_BUILD_STATUSES)[number];
export type TopicGroupingMode = (typeof TOPIC_GROUPING_MODES)[number];
export type TopicBuildPartialReason =
  (typeof TOPIC_BUILD_PARTIAL_REASONS)[number];
export type ContentTopicStatus = (typeof CONTENT_TOPIC_STATUSES)[number];
export type TopicRecommendation = (typeof TOPIC_RECOMMENDATIONS)[number];
export type TopicKeywordPlacement = (typeof TOPIC_KEYWORD_PLACEMENTS)[number];
export type KeywordSetAsideReason = (typeof KEYWORD_SET_ASIDE_REASONS)[number];
export type KeywordSource = (typeof KEYWORD_SOURCES)[number];
export type TopicReasonKey = (typeof TOPIC_REASON_KEYS)[number];
export type TopicMissing = (typeof TOPIC_MISSING)[number];
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const contentTopicListSchema = z.object({
  status: z.enum(CONTENT_TOPIC_STATUSES).optional(),
  recommendation: z.enum(TOPIC_RECOMMENDATIONS).optional(),
  intent: z.enum(KEYWORD_INTENTS).optional(),
  source: z.enum(KEYWORD_SOURCES).optional(),
  q: z.string().trim().max(200).optional(),
  sort: z.enum(["score", "volume", "name"]).optional(),
});

export const MAX_TOPIC_KEYWORD_IDS = 90;
export const CANNIBALIZATION_DAYS = [28, 90, 180] as const;

export const contentProjectSchema = z.object({ projectId: z.string().min(1) });

export const startTopicBuildSchema = contentProjectSchema.extend({
  maxCostUsd: z.number().min(0).max(100),
});

export const contentTopicsQuerySchema = contentProjectSchema.extend(
  contentTopicListSchema.shape,
);

export const contentTopicRefSchema = contentProjectSchema.extend({
  topicId: z.string().min(1),
});

export const createArticleFromTitleSchema = contentTopicRefSchema.extend({
  title: z.string().trim().min(1).max(200),
  keyword: z.string().trim().min(1).max(100),
});

export const polishTopicTitlesSchema = contentTopicRefSchema.extend({
  maxCostUsd: z.number().min(0).max(100),
});

export const refreshTopicSearchDataSchema = contentProjectSchema.extend({
  days: z.union([z.literal(28), z.literal(90), z.literal(180)]),
});

const topicIdSchema = z.string().min(1);
const keywordIdsSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_TOPIC_KEYWORD_IDS);

export const contentTopicActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.enum(["pin", "unpin", "reject", "restore"]),
    topicId: topicIdSchema,
  }),
  z.object({
    type: z.literal("rename"),
    topicId: topicIdSchema,
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    type: z.literal("merge"),
    topicId: topicIdSchema,
    intoTopicId: topicIdSchema,
    keepActionId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("split"),
    keywordIds: keywordIdsSchema,
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    type: z.literal("moveKeywords"),
    keywordIds: keywordIdsSchema,
    topicId: topicIdSchema.nullable(),
  }),
]);

export const updateContentTopicSchema = contentProjectSchema.extend({
  action: contentTopicActionSchema,
});

export type ContentTopicAction = z.infer<typeof contentTopicActionSchema>;

export const DEFAULT_PLAN_CAPACITY = 4;
// Two statements per topic, and one more, in one D1 batch of 100.
export const MAX_ACCEPT_TOPICS = 40;

const acceptTopicIdsSchema = z
  .array(topicIdSchema)
  .min(1)
  .max(MAX_ACCEPT_TOPICS);
const authorUserIdSchema = z.string().min(1).nullable().optional();
const perMonthSchema = z.number().int().min(1).max(60);

export const contentPlanListSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  q: z.string().trim().max(200).optional(),
});

/** MCP only: the app has one server function per operation. */
export const contentPlanActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("accept"),
    topicIds: acceptTopicIdsSchema,
  }),
  z.object({
    type: z.literal("move"),
    topicId: topicIdSchema,
    dueDate: z.iso.date(),
    authorUserId: authorUserIdSchema,
  }),
  z.object({
    type: z.literal("capacity"),
    perMonth: perMonthSchema,
  }),
  z.object({ type: z.literal("unaccept"), topicId: topicIdSchema }),
]);

export const contentPlanQuerySchema = contentProjectSchema.extend(
  contentPlanListSchema.shape,
);

export const acceptContentTopicsSchema = contentProjectSchema.extend({
  topicIds: acceptTopicIdsSchema,
});

export const planItemRefSchema = contentProjectSchema.extend({
  planItemId: z.string().min(1),
});

export const updatePlanItemSchema = planItemRefSchema
  .extend({
    dueDate: z.iso.date().optional(),
    authorUserId: authorUserIdSchema,
  })
  .refine(
    (value) => value.dueDate !== undefined || value.authorUserId !== undefined,
    { message: "Provide a date or an author." },
  );

export const setPlanCapacitySchema = contentProjectSchema.extend({
  perMonth: perMonthSchema,
});

export const contentPlanOverviewSchema = contentProjectSchema.extend({
  from: z.iso.date(),
  to: z.iso.date(),
});

export type TopicBuildEstimate = {
  costUsd: number;
  /** Null on self-hosted installs, which have no credits. */
  costCredits: number | null;
  dataCostUsd: number;
  modelCostUsd: number;
  freshKeywords: number;
  staleKeywords: number;
  /** Domains whose keywords would be bought. */
  competitors: string[];
  groupingMode: TopicGroupingMode;
  market: { locationCode: number; languageCode: string };
  missing: TopicMissing[];
};

// In the types below, null means "no data", never 0.
export type ContentPlanItem = {
  id: string;
  topicId: string;
  topic: string;
  score: number;
  recommendation: TopicRecommendation;
  targetUrl: string | null;
  authorUserId: string | null;
  /** YYYY-MM-DD */
  dueDate: string;
  placedBy: (typeof PLAN_PLACED_BY)[number];
  status: PlanStatus;
  actionId: string | null;
  contentItemId: string | null;
  publicationUrl: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ContentPlan = { capacity: number; items: ContentPlanItem[] };

export type ContentPlanOverview = {
  /** The Search Console period; `to` is at most its last final day. */
  period: { from: string; to: string };
  /** Of all published articles. Null with `impressionsReason`. */
  impressions: number | null;
  impressionsReason:
    | "not_connected"
    | "failed"
    | "no_published_pages"
    | "no_data"
    | null;
  /** Published articles with the most impressions in the period. */
  bestPages: {
    url: string;
    title: string;
    clicks: number;
    impressions: number;
    position: number;
  }[];
  /** All plan items by their status today, whatever the period. */
  planResults: Record<PlanStatus, number>;
};

export type ContentTopicRow = {
  id: string;
  name: string;
  status: ContentTopicStatus;
  origin: (typeof CONTENT_TOPIC_ORIGINS)[number];
  pinned: boolean;
  editedByUser: boolean;
  intent: string | null;
  recommendation: TopicRecommendation;
  reasonKey: TopicReasonKey;
  targetUrl: string | null;
  actionId: string | null;
  score: number;
  factors: {
    demand: number | null;
    difficulty: number | null;
    competitorGap: number | null;
    fit: number | null;
    aiVisibility: number | null;
    confidence: number | null;
  };
  mainKeyword: string | null;
  keywordCount: number;
  volume: number | null;
  keywordsWithoutVolume: number;
  volumeFetchedAt: string | null;
  difficulty: number | null;
  searchClicks: number | null;
  searchImpressions: number | null;
  position: number | null;
  searchFrom: string | null;
  searchTo: string | null;
  sources: { source: KeywordSource; detail: string; collectedAt: string }[];
  cannibalized: boolean;
  /** Null unless the topic is accepted. */
  plan: Pick<
    ContentPlanItem,
    "id" | "dueDate" | "status" | "contentItemId"
  > | null;
};

type TopicKeywordPage = {
  url: string;
  clicks: number;
  impressions: number;
  position: number;
};

export type TopicKeywordRow = {
  id: string;
  keyword: string;
  isMain: boolean;
  placement: TopicKeywordPlacement;
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent;
  volumeFetchedAt: string | null;
  searchClicks: number | null;
  searchImpressions: number | null;
  searchPosition: number | null;
  searchFrom: string | null;
  searchTo: string | null;
  setAsideReason: KeywordSetAsideReason | null;
  sources: {
    source: KeywordSource;
    detail: string;
    position: number | null;
    collectedAt: string;
  }[];
  pages: TopicKeywordPage[];
};

export type ContentTopicList = {
  topics: ContentTopicRow[];
  setAside: TopicKeywordRow[];
  market: TopicBuildEstimate["market"];
  /** The latest build. */
  build: {
    id: string;
    status: TopicBuildStatus;
    groupingMode: TopicGroupingMode;
    keywordCount: number | null;
    estimatedCostUsd: number;
    actualCostUsd: number;
    partialReason: TopicBuildPartialReason | null;
    error: ErrorCode | null;
    createdAt: string;
    completedAt: string | null;
  } | null;
  searchPeriod: { from: string | null; to: string | null; days: number };
  missing: TopicMissing[];
};

export type TopicBrief = {
  languageCode: string;
  markdown: string;
  /** Names of the empty sections. */
  missing: string[];
};

export type ContentTopicDetail = {
  topic: ContentTopicRow;
  keywords: TopicKeywordRow[];
  cannibalization: { keyword: string; pages: TopicKeywordPage[] }[];
  prompts: { id: string; text: string; topic: string | null }[];
  brief: TopicBrief;
};

export type TitleSuggestion = {
  title: string;
  keyword: string;
  volume: number | null;
  impressions: number | null;
  polished: boolean;
};

export type TopicTitles = {
  titles: TitleSuggestion[];
  volumesMissing: boolean;
  polishEstimateUsd: number | null;
};

export type PolishedTopicTitles = {
  titles: TitleSuggestion[];
  costUsd: number;
};
