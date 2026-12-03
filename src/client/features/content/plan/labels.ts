import { INTENT_LABELS } from "@/client/features/keywords/components/IntentBadge";
import {
  KEYWORD_INTENTS,
  type ContentTopicRow,
  type ContentTopicStatus,
  type KeywordSetAsideReason,
  type KeywordSource,
  type PlanStatus,
  type TopicBuildPartialReason,
  type TopicRecommendation,
  type TopicReasonKey,
} from "@/types/schemas/contentPlan";

export type TopicRow = ContentTopicRow;

/** Shown where a value is null: no data, never zero. */
export const NO_DATA = "no data";

/** Label for a topic's intent; null when it is missing or unknown. */
export function topicIntentLabel(topic: TopicRow) {
  const intent = KEYWORD_INTENTS.find((v) => v === topic.intent);
  return intent && intent !== "unknown" ? INTENT_LABELS[intent] : null;
}

export const RECOMMENDATION_LABELS: Record<TopicRecommendation, string> = {
  new_page: "New page",
  optimize: "Optimize",
  skip: "Skip",
};

export const REASON_LABELS: Record<TopicReasonKey, string> = {
  not_scored: "Not scored yet",
  ranks_well: "Your page already ranks well",
  own_page: "You have a page for this topic",
  cannibalization: "Several of your pages compete for these keywords",
  no_own_page: "No page of yours covers this topic",
  own_pages_unknown: "Your pages could not be checked",
};

export const TOPIC_STATUS_LABELS: Record<ContentTopicStatus, string> = {
  active: "Active",
  accepted: "Accepted",
  rejected: "Rejected",
  merged: "Merged",
};

export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  planned: "Planned",
  writing: "Writing",
  ready: "Ready",
  published: "Published",
  dropped: "Dropped",
};

export const SET_ASIDE_LABELS: Record<KeywordSetAsideReason, string> = {
  competitor_brand: "Competitor brand",
  own_brand: "Your brand",
  off_offer: "Off your offer",
  user: "Set aside by you",
};

export const SOURCE_LABELS: Record<KeywordSource, string> = {
  search_console: "Search Console",
  search_volume: "Keyword research",
  competitor: "Competitor",
  saved: "Saved keyword",
  fan_out: "AI fan-out",
  user: "Added by you",
};

export const PARTIAL_REASON_LABELS: Record<TopicBuildPartialReason, string> = {
  cap_reached: "The cost limit was reached",
  credits: "Credits ran out",
  source_failed: "A data source failed",
  model_failed: "The grouping model failed",
};
