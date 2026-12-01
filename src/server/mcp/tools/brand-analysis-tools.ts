import { z } from "zod";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { errorCodeSchema } from "@/shared/error-codes";
import {
  formatMcpTable,
  truncatedCell,
  type McpTableColumn,
} from "@/server/mcp/table";
import {
  BRAND_ANALYSIS_RUN_STATUSES,
  createGapRecommendationSchema,
  getBrandAnalysisSchema,
  startBrandAnalysisSchema,
} from "@/types/schemas/brandAnalysis";

const brandAnalysisPath = (projectId: string) =>
  `/p/${projectId}/brand-analysis`;

// ─── run_brand_analysis ──────────────────────────────────────────────────────

const runInputSchema = {
  projectId: projectIdSchema,
  from: startBrandAnalysisSchema.shape.from.describe(
    "First day of the window (YYYY-MM-DD, UTC). Defaults to 28 days before `to`.",
  ),
  to: startBrandAnalysisSchema.shape.to.describe(
    "Last day of the window (YYYY-MM-DD, UTC, inclusive). Defaults to today.",
  ),
} as const;

type RunArgs = z.infer<z.ZodObject<typeof runInputSchema>>;

export const runBrandAnalysisTool = {
  name: "run_brand_analysis",
  config: {
    title: "Run brand analysis",
    description:
      "Analyse the project's tracked AI answers in a date window: which topics competitors win and why, where the brand is missed, sentiment, and statements that conflict with the project's context. This is a paid run: it uses LLM credits and, on hosted OpenSEO, the organization's monthly brand_analysis allowance. It needs completed AI visibility tracking runs with answers inside the window (see run_ai_visibility_check); it fails when there are none. The analysis runs in the background: poll get_brand_analysis with the returned runId until the status is completed or failed. Returns estimatedCredits (null when self-hosted).",
    inputSchema: runInputSchema,
    outputSchema: z.looseObject({
      runId: z.string(),
      status: z.literal("queued"),
      estimatedCredits: z.number().nullable(),
      estimatedSeconds: z.number(),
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
    const { runId, estimatedCredits, estimatedSeconds } =
      await BrandAnalysisService.start({
        customer: { ...context.billing, projectId: args.projectId },
        from: args.from,
        to: args.to,
      });
    return mcpResponse({
      text: `Started brand analysis ${runId} (${estimatedCredits !== null ? `about ${estimatedCredits} credits, ` : ""}~${estimatedSeconds}s). Poll get_brand_analysis with this runId until it is completed.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        brandAnalysisPath(args.projectId),
      ),
      structuredContent: {
        runId,
        status: "queued" as const,
        estimatedCredits,
        estimatedSeconds,
      },
    });
  }),
};

// ─── get_brand_analysis ──────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  runId: getBrandAnalysisSchema.shape.runId.describe(
    "Run id from run_brand_analysis. Omit to get the project's latest run.",
  ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

type TopicRow = {
  id: string;
  topic: string;
  leaderName: string;
  gapPct: number;
  severity: string | null;
  whyLeaderWins: string | null;
};

const TOPIC_COLUMNS: McpTableColumn<TopicRow>[] = [
  { header: "ID", value: (t) => t.id },
  { header: "Topic", value: (t) => t.topic, format: truncatedCell(60) },
  { header: "Leader", value: (t) => t.leaderName },
  { header: "Gap %", value: (t) => Math.round(t.gapPct) },
  { header: "Severity", value: (t) => t.severity ?? "none" },
  {
    header: "Why the leader wins",
    value: (t) => t.whyLeaderWins ?? "",
    format: truncatedCell(100),
  },
];

export const getBrandAnalysisTool = {
  name: "get_brand_analysis",
  config: {
    title: "Get brand analysis",
    description:
      "Get a brand analysis started by run_brand_analysis: topics where competitors lead (gap size, severity, why the leader wins, why the brand is missed), sentiment trend, statements conflicting with the project's context, and allowance usage. While the status is queued or running the analysis is still in progress, so poll again with the runId; a failed run carries run.error (an error code) and no topics. Omit runId to get the project's latest run. Uses no credits or allowance.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      usage: z.looseObject({
        used: z.number(),
        limit: z.number().nullable(),
        resetsAt: z.string(),
      }),
      run: z
        .looseObject({
          id: z.string(),
          status: z.enum(BRAND_ANALYSIS_RUN_STATUSES),
          windowStart: z.string(),
          windowEnd: z.string(),
          error: errorCodeSchema.nullable(),
        })
        .nullable(),
      counts: z.looseObject({
        topics: z.number(),
        uniqueLeaders: z.number(),
        gaps: z.number(),
        statements: z.number(),
      }),
      brandMentioned: z.boolean(),
      topics: z.array(z.looseObject({ topic: z.string() })),
      statements: z.array(z.looseObject({ statement: z.string() })),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const view = await BrandAnalysisService.get({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
      runId: args.runId,
    });
    const { run } = view;
    const text = !run
      ? "No brand analysis has been run for this project yet. Use run_brand_analysis."
      : run.status === "queued" || run.status === "running"
        ? `Brand analysis ${run.id} is ${run.status}. Poll get_brand_analysis again with this runId.`
        : run.status === "failed"
          ? `Brand analysis ${run.id} failed${run.error ? ` (${run.error})` : ""}. Run it again with run_brand_analysis.`
          : [
              `Brand analysis ${run.id} (${run.windowStart} to ${run.windowEnd}): ${view.counts.gaps} gap topics of ${view.counts.topics}, ${view.counts.uniqueLeaders} leaders, ${view.counts.statements} conflicting statements.`,
              formatMcpTable(view.topics, TOPIC_COLUMNS),
              ...(view.brandMentioned
                ? []
                : [
                    "No analysed answer mentions the brand, so sentiment and the consistency audit have no data.",
                  ]),
              ...(view.brandMentioned && run.consistencyAudited === false
                ? [
                    "The consistency audit was skipped (credits ran out, or the project has no context or profile to compare against), so 0 conflicting statements does not mean none.",
                  ]
                : []),
            ].join("\n\n");
    return mcpResponse({
      text,
      meta: buildProjectMeta(
        context,
        args.projectId,
        brandAnalysisPath(args.projectId),
      ),
      structuredContent: view,
    });
  }),
};

// ─── create_recommendation_from_gap ──────────────────────────────────────────

const createRecommendationInputSchema = {
  projectId: projectIdSchema,
  topicId: createGapRecommendationSchema.shape.topicId.describe(
    "topics[].id from get_brand_analysis",
  ),
  gapPct: createGapRecommendationSchema.shape.gapPct.describe(
    "That topic's gapPct; only used to order this project's recommendations",
  ),
} as const;

type CreateRecommendationArgs = z.infer<
  z.ZodObject<typeof createRecommendationInputSchema>
>;

export const createRecommendationFromGapTool = {
  name: "create_recommendation_from_gap",
  config: {
    title: "Create recommendation from gap",
    description:
      "Turn a brand-analysis gap topic (a topics[].id from get_brand_analysis) into a Write recommendation in the content studio, for the prompt its evidence answers cover most. Uses no credits. Each call adds a recommendation. List them with get_content_recommendations, then draft one with generate_article.",
    inputSchema: createRecommendationInputSchema,
    outputSchema: z.looseObject({
      recommendationId: z.string(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(
    async (args: CreateRecommendationArgs, context) => {
      const { recommendationId } =
        await BrandAnalysisService.createRecommendationFromGap({
          projectId: args.projectId,
          topicId: args.topicId,
          gapPct: args.gapPct,
        });
      return mcpResponse({
        text: `Created recommendation ${recommendationId} from the gap. Use get_content_recommendations to see it, then generate_article to draft it.`,
        meta: buildProjectMeta(
          context,
          args.projectId,
          brandAnalysisPath(args.projectId),
        ),
        structuredContent: { recommendationId },
      });
    },
  ),
};
