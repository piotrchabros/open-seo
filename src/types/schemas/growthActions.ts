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

export const IMPACT_METRICS = [
  "ai_visibility",
  "ai_citation_rate",
  "gsc_clicks",
  "gsc_impressions",
  "gsc_position",
  "rank_position",
] as const;

export const MEASUREMENT_STATUSES = [
  "pending",
  "compared",
  "not_enough_data",
] as const;

export const MEASUREMENT_REASONS = [
  "too_few_answers",
  "no_impressions",
  "no_rank_data",
  "not_connected",
  "target_removed",
  "reopened",
  "branded_prompt",
  // Never stored: an action without a target has no measurements.
  "no_target",
] as const;

export const RECHECK_STATUSES = ["queued", "running"] as const;

export const RECHECK_OUTCOMES = [
  "resolved",
  "still_detected",
  "failed",
] as const;

export const CITED_PAGE_CLASSES = [
  "listicle",
  "directory",
  "other",
  "unknown",
] as const;

export const CITED_PAGE_CLASS_SOURCES = ["rule", "user"] as const;

export const CITED_PAGE_CHECK_STATUSES = [
  "unchecked",
  "checked",
  "unreadable",
] as const;

/** The short labels an action row can carry, shared by the app and MCP. */
export const ACTION_LABELS = {
  stillDetected: "Still detected",
  resolvedAutomatically: "Resolved automatically",
  awaitingRecheck: "Deployed, awaiting re-check",
  noLongerReported: "No longer reported",
  removed: "Removed",
} as const;

export type GrowthActionType = (typeof GROWTH_ACTION_TYPES)[number];
export type GrowthActionStatus = (typeof GROWTH_ACTION_STATUSES)[number];
export type GrowthActionOrigin = (typeof GROWTH_ACTION_ORIGINS)[number];
export type OpportunityLevel = (typeof OPPORTUNITY_LEVELS)[number];
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
export type CitedPageClass = (typeof CITED_PAGE_CLASSES)[number];
export type CitedPageCheckStatus = (typeof CITED_PAGE_CHECK_STATUSES)[number];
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

export const USER_ACTION_STATUSES = [
  "open",
  "in_progress",
  "done",
  "dismissed",
] as const;
export type UserActionStatus = (typeof USER_ACTION_STATUSES)[number];

const actionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("prompt"), promptId: z.string().min(1) }),
  z.object({
    kind: z.literal("page"),
    url: z.string().trim().min(1).max(2048),
  }),
  z.object({
    kind: z.literal("keyword"),
    keyword: z.string().trim().min(1).max(200),
  }),
]);

const actionFieldSchemas = {
  title: z.string().trim().min(1).max(200),
  theme: z.string().trim().min(1).max(80),
  reason: z.string().trim().max(2000),
  steps: z.string().trim().max(5000),
  opportunity: z.enum(OPPORTUNITY_LEVELS),
  effort: z.enum(EFFORT_LEVELS),
  assigneeUserId: z.string().min(1),
  dueDate: z.iso.date(),
};

export const growthActionCreateSchema = z.object({
  type: z.enum(GROWTH_ACTION_TYPES),
  title: actionFieldSchemas.title,
  theme: actionFieldSchemas.theme.optional(),
  reason: actionFieldSchemas.reason.optional(),
  steps: actionFieldSchemas.steps.optional(),
  opportunity: actionFieldSchemas.opportunity,
  effort: actionFieldSchemas.effort,
  assigneeUserId: actionFieldSchemas.assigneeUserId.optional(),
  dueDate: actionFieldSchemas.dueDate.optional(),
  targets: z.array(actionTargetSchema).max(25).optional(),
});

export const MAX_DRAFT_CHARS = 10_000;

export const growthActionPatchSchema = z
  .strictObject({
    title: actionFieldSchemas.title,
    theme: actionFieldSchemas.theme,
    reason: actionFieldSchemas.reason,
    steps: actionFieldSchemas.steps,
    opportunity: actionFieldSchemas.opportunity,
    effort: actionFieldSchemas.effort,
    assigneeUserId: actionFieldSchemas.assigneeUserId.nullable(),
    dueDate: actionFieldSchemas.dueDate.nullable(),
    draftMarkdown: z.string().max(MAX_DRAFT_CHARS).nullable(),
    targets: z.array(actionTargetSchema).min(1).max(25),
  })
  .partial()
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "Provide at least one field to change.",
  });

export type GrowthActionCreate = z.infer<typeof growthActionCreateSchema>;
export type GrowthActionPatch = z.infer<typeof growthActionPatchSchema>;

const projectId = z.string().min(1);

export const growthActionViewSchema = growthActionListSchema.required({
  view: true,
});

export const growthProjectSchema = z.object({ projectId });

export const growthActionRefSchema = z.object({
  projectId,
  actionId: z.string().min(1),
});

export const growthIssuePagesSchema = z.object({
  projectId,
  auditId: z.string().min(1),
  issueType: z.string().min(1),
});

export const createGrowthActionSchema = growthActionCreateSchema.extend({
  projectId,
});

export const updateGrowthActionSchema = growthActionRefSchema.extend({
  patch: growthActionPatchSchema,
});

export const submitActionIndexingSchema = growthActionRefSchema.extend({
  urls: z.array(z.string().min(1).max(2048)).min(1).max(25),
  confirmed: z.literal(true),
});

export const recheckGrowthActionSchema = growthActionRefSchema.extend({
  confirmed: z.boolean().optional(),
});

export const generateOutreachDraftSchema = growthActionRefSchema.extend({
  maxCostUsd: z.number().nonnegative(),
});

export const MAX_STATUS_IDS = 500;

export const changeGrowthActionStatusSchema = z.object({
  projectId,
  actionIds: z.array(z.string().min(1)).min(1).max(MAX_STATUS_IDS),
  to: z.enum(USER_ACTION_STATUSES),
  note: z.string().trim().max(500).optional(),
});

export const growthImpactSchema = z.object({
  projectId,
  actionId: z.string().min(1).optional(),
  status: z.enum(MEASUREMENT_STATUSES).optional(),
  q: z.string().min(1).optional(),
});

/** URL state of the Actions page. */
export const actionsSearchSchema = z.object({
  tab: z
    .enum(["review", "tasks", "issues", "analysis", "impact"])
    .catch("review")
    .default("review"),
  analysisId: z.string().min(1).optional().catch(undefined),
  actionId: z.string().min(1).optional().catch(undefined),
  q: z.string().max(200).optional().catch(undefined),
  type: z.enum(GROWTH_ACTION_TYPES).optional().catch(undefined),
  status: z.enum(GROWTH_ACTION_STATUSES).optional().catch(undefined),
  opportunity: z.enum(OPPORTUNITY_LEVELS).optional().catch(undefined),
  assignee: z.string().min(1).optional().catch(undefined),
  severity: z.enum(["critical", "warning", "info"]).optional().catch(undefined),
  issueType: z.string().min(1).optional().catch(undefined),
  measurement: z.enum(MEASUREMENT_STATUSES).optional().catch(undefined),
  metric: z.enum(IMPACT_METRICS).optional().catch(undefined),
});
export type ActionsSearch = z.infer<typeof actionsSearchSchema>;

export const citedPagesSchema = z.object({
  projectId,
  class: z.enum(CITED_PAGE_CLASSES).optional(),
  checkStatus: z.enum(CITED_PAGE_CHECK_STATUSES).optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

export const setCitedPageClassSchema = z.object({
  projectId,
  citedPageId: z.string().min(1),
  class: z.enum(CITED_PAGE_CLASSES),
});

export const checkCitedPagesSchema = z.object({
  projectId,
  citedPageIds: z.array(z.string().min(1)).min(1).max(25).optional(),
});
