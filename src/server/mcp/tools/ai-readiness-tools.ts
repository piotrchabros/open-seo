import { z } from "zod";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  formatMcpTable,
  percentCell,
  truncatedCell,
  type McpTableColumn,
} from "@/server/mcp/table";
import {
  READINESS_CHECK_LABELS,
  READINESS_CHECKS,
  readinessUrlsSchema,
  type ReadinessOutcome,
  type ReadinessResultView,
} from "@/types/schemas/readiness";

const readinessPath = (projectId: string) => `/p/${projectId}/readiness`;

// ─── run_ai_readiness_audit ──────────────────────────────────────────────────

const runInputSchema = {
  projectId: projectIdSchema,
  urls: readinessUrlsSchema.describe(
    "Absolute URLs of pages to check (up to 25). Duplicates are checked once.",
  ),
} as const;

type RunArgs = z.infer<z.ZodObject<typeof runInputSchema>>;

export const runAiReadinessAuditTool = {
  name: "run_ai_readiness_audit",
  config: {
    title: "Run AI readiness audit",
    description:
      "Check pages for 8 AI-readiness checks: HowTo, FAQ, Breadcrumb and Organization schema, content structure, AI crawler access, authority signals, and reading age. Each URL uses the organization's monthly URL allowance; URLs that turn out to be unreachable are refunded. URLs on private or blocked hosts are recorded as unreachable and use no allowance. The audit runs in the background: poll get_ai_readiness_audit with the returned auditId until the status is completed or failed.",
    inputSchema: runInputSchema,
    outputSchema: z.looseObject({
      auditId: z.string(),
      status: z.literal("queued"),
      urlCount: z.number(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: RunArgs, context) => {
    const { auditId, urlCount } = await ReadinessService.startAudit({
      customer: { ...context.billing, projectId: args.projectId },
      urls: args.urls,
    });
    return mcpResponse({
      text: `Started AI readiness audit ${auditId} for ${urlCount} URL${urlCount === 1 ? "" : "s"}. Poll get_ai_readiness_audit with this auditId until it is completed.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        readinessPath(args.projectId),
      ),
      structuredContent: { auditId, status: "queued" as const, urlCount },
    });
  }),
};

// ─── get_ai_readiness_audit ──────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  auditId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Audit id from run_ai_readiness_audit. Omit to get the project's latest audit.",
    ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

const OUTCOME_SYMBOL: Record<ReadinessOutcome, string> = {
  pass: "✓",
  fail: "✗",
  na: "—",
};

const RESULT_COLUMNS: McpTableColumn<ReadinessResultView>[] = [
  { header: "URL", value: (r) => r.url, format: truncatedCell(80) },
  ...READINESS_CHECKS.map((check) => ({
    header: READINESS_CHECK_LABELS[check],
    value: (r: ReadinessResultView) =>
      r.status === "checked" && r.checks[check]
        ? OUTCOME_SYMBOL[r.checks[check]]
        : "—",
  })),
  { header: "Reading age", value: (r) => r.readingAge },
  {
    header: "Score",
    value: (r) =>
      r.status === "unreachable"
        ? `unreachable: ${r.error ?? "could not be checked"}`
        : r.status === "pending"
          ? "pending"
          : r.score,
    format: (value) =>
      typeof value === "number" ? percentCell(value) : String(value),
  },
];

export const getAiReadinessAuditTool = {
  name: "get_ai_readiness_audit",
  config: {
    title: "Get AI readiness audit",
    description:
      "Get an AI readiness audit started by run_ai_readiness_audit: per-URL pass/fail for the 8 checks (HowTo, FAQ, Breadcrumb and Organization schema, structure, AI crawler access, authority signals, reading age), scores, and fixes. While the status is queued or running the audit is still in progress, so poll again with the auditId. Omit auditId to get the project's latest audit. Uses no allowance.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      audit: z
        .looseObject({
          id: z.string(),
          status: z.enum(["queued", "running", "completed", "failed"]),
          urlCount: z.number(),
          passed: z.number(),
          applicable: z.number(),
        })
        .nullable(),
      results: z.array(
        z.looseObject({
          url: z.string(),
          status: z.enum(["pending", "checked", "unreachable"]),
        }),
      ),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const detail = await ReadinessService.getAudit({
      projectId: args.projectId,
      organizationId: context.billing.organizationId,
      auditId: args.auditId,
    });
    const meta = buildProjectMeta(
      context,
      args.projectId,
      readinessPath(args.projectId),
    );
    if (!detail) {
      return mcpResponse({
        text: "No AI readiness audits yet. Start one with run_ai_readiness_audit.",
        meta,
        structuredContent: { audit: null, results: [] },
      });
    }
    const { audit, results } = detail;
    const fixes = results.flatMap((r) =>
      r.fixes.map(
        (fix) =>
          `- ${r.url} (${READINESS_CHECK_LABELS[fix.check]}): ${fix.text}`,
      ),
    );
    const text = [
      `Audit ${audit.id}: ${audit.status}. ${audit.checkedCount} of ${audit.urlCount} URLs checked, ${audit.unreachableCount} unreachable. ${audit.passed} of ${audit.applicable} applicable checks passed.${audit.status === "queued" || audit.status === "running" ? " Still in progress; poll again." : ""}`,
      formatMcpTable(results, RESULT_COLUMNS),
      ...(fixes.length > 0 ? ["Fixes:", ...fixes] : []),
    ].join("\n");
    return mcpResponse({ text, meta, structuredContent: detail });
  }),
};
