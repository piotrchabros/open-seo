import { z } from "zod";

export const GROWTH_ACTION_TYPES = [
  "content",
  "optimize",
  "outreach",
  "technical",
  "schema",
  "indexing",
  "facts",
  "other",
] as const;

export const GROWTH_ACTION_STATUSES = [
  "proposed",
  "open",
  "in_progress",
  "done",
  "measured",
  "dismissed",
  "no_longer_applies",
] as const;

export const GROWTH_ACTION_ORIGINS = [
  "imported",
  "analysis",
  "agent",
  "user",
] as const;

export const OPPORTUNITY_LEVELS = ["high", "medium", "low"] as const;

export const EFFORT_LEVELS = ["small", "medium", "large"] as const;

export const ACTION_SOURCE_KINDS = [
  "content_recommendation",
  "schema_recommendation",
  "audit_issue",
  "cited_page",
  "brand_statement",
  "analysis_signal",
  "topic",
] as const;

export const ACTION_SOURCE_STATES = [
  "open",
  "closed",
  "resolved",
  "withdrawn",
] as const;

export const ACTION_TARGET_KINDS = ["prompt", "page", "keyword"] as const;

export const ACTION_ACTOR_KINDS = [
  "user",
  "agent",
  "mcp",
  "analysis",
  "system",
] as const;

export const ACTION_EVENT_REASONS = [
  "kept",
  "dismissed",
  "started",
  "completed",
  "reopened",
  "source_closed",
  "resolved_automatically",
  "recheck_passed",
  "no_longer_applies",
  "opportunity_rose",
  "reappeared",
  "measured",
  "imported",
  "created",
] as const;

export const ACTION_EVIDENCE_KINDS = [
  "finding",
  "metric",
  "answer",
  "page",
  "link",
] as const;

export const ACTION_PROVENANCES = ["measured", "estimated", "missing"] as const;

export const ACTION_RETURN_REASONS = [
  "opportunity_rose",
  "reappeared",
] as const;

export type GrowthActionType = (typeof GROWTH_ACTION_TYPES)[number];
export type GrowthActionStatus = (typeof GROWTH_ACTION_STATUSES)[number];
export type GrowthActionOrigin = (typeof GROWTH_ACTION_ORIGINS)[number];
export type OpportunityLevel = (typeof OPPORTUNITY_LEVELS)[number];
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
export type ActionSourceKind = (typeof ACTION_SOURCE_KINDS)[number];
export type ActionSourceState = (typeof ACTION_SOURCE_STATES)[number];
export type ActionTargetKind = (typeof ACTION_TARGET_KINDS)[number];
export type ActionActorKind = (typeof ACTION_ACTOR_KINDS)[number];
export type ActionEventReason = (typeof ACTION_EVENT_REASONS)[number];

export const growthActionListSchema = z.object({
  projectId: z.string().min(1),
  view: z.enum(["review", "tasks"]).optional(),
  type: z.enum(GROWTH_ACTION_TYPES).optional(),
  status: z.enum(GROWTH_ACTION_STATUSES).optional(),
  theme: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
});
