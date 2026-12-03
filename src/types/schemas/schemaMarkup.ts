import { z } from "zod";

export const SCHEMA_CHECK_MODES = ["page", "site"] as const;
export const SCHEMA_CHECK_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const;
export const SCHEMA_PAGE_STATUSES = [
  "ok",
  "has_issues",
  "no_schema",
  "unreachable",
  "pending",
] as const;
export const SCHEMA_ISSUE_SEVERITIES = [
  "critical",
  "recommended",
  "parse_error",
] as const;
export const SCHEMA_RECOMMENDATION_STAGES = [
  "generate",
  "deploy",
  "recheck",
  "resolved",
  "dismissed",
] as const;
export const SCHEMA_OPEN_STAGES = ["generate", "deploy", "recheck"] as const;
export const SCHEMA_RECOMMENDATION_SCOPES = ["site", "page"] as const;
export const SCHEMA_REASON_KEYS = [
  "missing_organization",
  "missing_website",
  "missing_breadcrumb",
  "critical_issues",
] as const;
export const SCHEMA_GENERATABLE_TYPES = [
  "Organization",
  "WebSite",
  "BreadcrumbList",
  "FAQPage",
  "Article",
] as const;

export type SchemaCheckMode = (typeof SCHEMA_CHECK_MODES)[number];
export type SchemaCheckStatus = (typeof SCHEMA_CHECK_STATUSES)[number];
export type SchemaPageStatus = (typeof SCHEMA_PAGE_STATUSES)[number];
export type SchemaIssueSeverity = (typeof SCHEMA_ISSUE_SEVERITIES)[number];
export type SchemaRecommendationStage =
  (typeof SCHEMA_RECOMMENDATION_STAGES)[number];
type SchemaRecommendationScope = (typeof SCHEMA_RECOMMENDATION_SCOPES)[number];
export type SchemaReasonKey = (typeof SCHEMA_REASON_KEYS)[number];
export type SchemaGeneratableType = (typeof SCHEMA_GENERATABLE_TYPES)[number];

export const SCHEMA_REASON_TEXT: Record<SchemaReasonKey, string> = {
  missing_organization:
    "Generate and deploy schema for the whole site: AI assistants use Organization markup to identify your business and connect it to your profiles.",
  missing_website:
    "Generate and deploy schema for the whole site: WebSite markup tells search engines and AI assistants the canonical name and address of your site.",
  missing_breadcrumb:
    "This page has no BreadcrumbList markup, so assistants cannot see where it sits in your site.",
  critical_issues:
    "Existing markup on this page is missing required properties, which can stop it being used at all.",
};

export const schemaCheckModeSchema = z.enum(SCHEMA_CHECK_MODES);
export const schemaUrlSchema = z.string().trim().min(1).max(2048);

export type SchemaIssue = {
  type: string;
  property: string | null;
  severity: SchemaIssueSeverity;
};

export type SchemaHistoryPage = {
  id: string;
  url: string;
  status: SchemaPageStatus;
  error: string | null;
  types: string[];
  issues: SchemaIssue[];
};

export type SchemaCheckView = {
  id: string;
  mode: SchemaCheckMode;
  rootUrl: string;
  domain: string;
  status: SchemaCheckStatus;
  createdAt: string;
  completedAt: string | null;
  pages: SchemaHistoryPage[];
};

export type SchemaRecommendationView = {
  id: string;
  domain: string;
  schemaType: SchemaGeneratableType;
  scope: SchemaRecommendationScope;
  pageUrl: string | null;
  stage: SchemaRecommendationStage;
  priority: number;
  reasonKey: SchemaReasonKey;
  sourceCheckId: string;
  generatedMarkup: string | null;
  instructions: string[];
  deployedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SchemaOverview = {
  usage: { used: number; limit: number | null; resetsAt: string };
  recommendations: SchemaRecommendationView[];
  latestCheck: SchemaCheckView | null;
};

export type SchemaCheckList = {
  checks: SchemaCheckView[];
  nextCursor: string | null;
};

export const startSchemaCheckSchema = z.object({
  projectId: z.string().min(1),
  mode: schemaCheckModeSchema,
  url: schemaUrlSchema,
});

export const schemaRecommendationInputSchema = z.object({
  projectId: z.string().min(1),
  recommendationId: z.string().min(1),
});

export const generateSchemaForTypeSchema = z.object({
  projectId: z.string().min(1),
  type: z.enum(SCHEMA_GENERATABLE_TYPES),
  url: schemaUrlSchema.optional(),
});

/** URL state of the Schema markup page. */
export const schemaSearchSchema = z.object({
  recommendation: z.string().min(1).optional().catch(undefined),
  type: z.enum(SCHEMA_GENERATABLE_TYPES).optional().catch(undefined),
  url: schemaUrlSchema.optional().catch(undefined),
});
export type SchemaSearch = z.infer<typeof schemaSearchSchema>;

export const schemaOverviewFiltersSchema = z.object({
  result: z.enum(SCHEMA_PAGE_STATUSES).optional(),
  type: z.string().max(100).optional(),
  url: z.string().trim().max(200).optional(),
});

export const schemaOverviewInputSchema = z.object({
  projectId: z.string().min(1),
});

export const schemaHistoryInputSchema = schemaOverviewFiltersSchema.extend({
  projectId: z.string().min(1),
  cursor: z.string().max(200).optional(),
});

export type SchemaOverviewFilters = z.infer<typeof schemaOverviewFiltersSchema>;
