import { z } from "zod";

export const READINESS_CHECKS = [
  "howto",
  "organization",
  "breadcrumb",
  "faq",
  "structure",
  "crawl",
  "authority",
  "style",
] as const;
export const READINESS_OUTCOMES = ["pass", "fail", "na"] as const;
export const READINESS_AUDIT_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
] as const;
export const READINESS_RESULT_STATUSES = [
  "pending",
  "checked",
  "unreachable",
] as const;

export type ReadinessCheck = (typeof READINESS_CHECKS)[number];
export type ReadinessOutcome = (typeof READINESS_OUTCOMES)[number];
export type ReadinessAuditStatus = (typeof READINESS_AUDIT_STATUSES)[number];
export type ReadinessResultStatus = (typeof READINESS_RESULT_STATUSES)[number];

export const READINESS_CHECK_LABELS: Record<ReadinessCheck, string> = {
  howto: "HowTo",
  organization: "Organization",
  breadcrumb: "Breadcrumb",
  faq: "FAQ",
  structure: "Structure",
  crawl: "AI crawl",
  authority: "Authority",
  style: "Style",
};

export const readinessUrlsSchema = z
  .array(z.string().trim().min(1).max(2048))
  .min(1)
  .max(25);

export const readinessProjectSchema = z.object({
  projectId: z.string().min(1),
});

export const readinessHistoryInputSchema = readinessProjectSchema.extend({
  cursor: z.string().max(200).optional(),
  url: z.string().trim().max(200).optional(),
});

export const startReadinessAuditSchema = z.object({
  projectId: z.string().min(1),
  urls: readinessUrlsSchema,
});

export const getReadinessAuditSchema = z.object({
  projectId: z.string().min(1),
  auditId: z.string().min(1),
});

export const readinessSearchSchema = z.object({
  audit: z.string().optional(),
  url: z.string().optional(),
});

export type ReadinessCheckRow = {
  check: ReadinessCheck;
  outcome: ReadinessOutcome;
  detail: string | null;
};

export type ReadinessAuditSummary = {
  id: string;
  status: ReadinessAuditStatus;
  urlCount: number;
  createdAt: string;
  completedAt: string | null;
  durationMs: number | null;
  passed: number;
  applicable: number;
  checkedCount: number;
  unreachableCount: number;
};

export type ReadinessResultView = {
  id: string;
  url: string;
  status: ReadinessResultStatus;
  error: string | null;
  checks: Partial<Record<ReadinessCheck, ReadinessOutcome>>;
  readingAge: number | null;
  questionRatio: number | null;
  passed: number | null;
  applicable: number | null;
  /** 0..1 */
  score: number | null;
  fixes: { check: ReadinessCheck; text: string }[];
};

export type ReadinessAuditDetail = {
  audit: ReadinessAuditSummary;
  results: ReadinessResultView[];
};

export type ReadinessHistoryRow = ReadinessAuditSummary & { urls: string[] };

export type ReadinessHistoryPage = {
  audits: ReadinessHistoryRow[];
  nextCursor: string | null;
};

export type ReadinessOverview = {
  usage: { used: number; limit: number | null; resetsAt: string };
  lastAudit: ReadinessAuditSummary | null;
  passed: number;
  applicable: number;
  passRate: number | null;
  mostMissingCheck: ReadinessCheck | null;
  avgReadingAge: number | null;
  recommendedReadingAge: { min: number; max: number };
};
