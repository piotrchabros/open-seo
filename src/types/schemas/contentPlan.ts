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

export type KeywordSetAsideReason = (typeof KEYWORD_SET_ASIDE_REASONS)[number];
export type KeywordSource = (typeof KEYWORD_SOURCES)[number];
