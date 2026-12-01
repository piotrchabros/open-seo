import { z } from "zod";
import {
  loadAiVisibilityMetrics,
  loadAiVisibilityMovers,
} from "@/server/features/ai-visibility/services/aiVisibilityMetrics";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  formatMcpTable,
  positionCell,
  truncatedCell,
  type McpTableColumn,
} from "@/server/mcp/table";
import type { AiVisibilityMetricRow } from "@/shared/ai-visibility-metrics";
import { aiMetricsInputSchema } from "@/types/schemas/ai-visibility";

const MAX_PROMPT_ROWS = 100;

const { from, to, engines, topic } = aiMetricsInputSchema.shape;

const inputSchema = {
  projectId: projectIdSchema,
  from: from.describe("First UTC day of the window, YYYY-MM-DD (inclusive)."),
  to: to.describe("Last UTC day of the window, YYYY-MM-DD (inclusive)."),
  engines: engines.describe(
    "Limit to these AI engines. Omit to include every engine.",
  ),
  topic: topic.describe("Limit to prompts in this topic. Omit for all topics."),
  groupBy: z
    .enum(["engine", "topic", "prompt"])
    .default("engine")
    .describe(
      "How to split the rows: per AI engine, per prompt topic, or per prompt (top 100 by answers).",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

const sentimentSchema = z.looseObject({
  positive: z.number(),
  neutral: z.number(),
  negative: z.number(),
  unassessed: z.number(),
});

const rowSchema = z.looseObject({
  key: z.string(),
  label: z.string(),
  answers: z.number(),
  mentions: z.number(),
  citations: z.number(),
  visibility: z.number().nullable(),
  reachIndex: z.number().nullable(),
  avgPosition: z.number().nullable(),
  citationRate: z.number().nullable(),
  sentiment: sentimentSchema,
});

const ROW_COLUMNS: McpTableColumn<AiVisibilityMetricRow>[] = [
  { header: "Key", value: (r) => r.key },
  { header: "Label", value: (r) => r.label, format: truncatedCell(60) },
  { header: "Answers", value: (r) => r.answers },
  { header: "Visibility %", value: (r) => r.visibility },
  { header: "Reach %", value: (r) => r.reachIndex },
  {
    header: "Avg position",
    value: (r) => r.avgPosition,
    format: positionCell,
  },
  { header: "Citation rate %", value: (r) => r.citationRate },
];

type Mover = {
  promptId: string;
  text: string;
  before: number;
  after: number;
  delta: number;
};

const MOVER_COLUMNS: McpTableColumn<Mover>[] = [
  { header: "Prompt ID", value: (m) => m.promptId },
  { header: "Prompt", value: (m) => m.text, format: truncatedCell(60) },
  { header: "Before %", value: (m) => m.before },
  { header: "After %", value: (m) => m.after },
  { header: "Delta (pts)", value: (m) => m.delta },
];

export const getAiVisibilityMetricsTool = {
  name: "get_ai_visibility_metrics",
  config: {
    title: "Get AI visibility metrics",
    description:
      "Read AI visibility metrics for a date window from stored answers of finished runs, split by engine, topic, or prompt. Branded prompts are excluded. Each row has: visibility (% of answers that mention the brand), reachIndex (visibility averaged across the engines that answered, each engine weighted equally), avgPosition (average rank of the brand among tracked brands in answers that mention it; 1 = best), citationRate (% of answers that cite the brand's site), and a sentiment split of own-brand mentions from an AI assessment (positive, neutral, negative, unassessed). Rates are null when there are no answers. Also returns movers: the prompts whose visibility rose or fell most versus the equal-length window before, which needs a window of at least 7 days (otherwise eligible is false with reason min_7_days, or no_previous_runs when the previous window has no finished runs); unchanged prompts are omitted. excludedAnswers counts failed collections left out of the rates. Uses no credits. For one run's answers, use get_ai_visibility_results; for period-over-period totals, use get_ai_visibility_trend.",
    inputSchema,
    outputSchema: z.looseObject({
      from: z.string(),
      to: z.string(),
      groupBy: z.enum(["engine", "topic", "prompt"]),
      overall: rowSchema,
      rows: z.array(rowSchema),
      excludedAnswers: z.number(),
      runs: z.number(),
      movers: z.looseObject({
        eligible: z.boolean(),
        reason: z.string().optional(),
        movers: z.array(
          z.looseObject({
            promptId: z.string(),
            text: z.string(),
            topic: z.string(),
            before: z.number(),
            after: z.number(),
            delta: z.number(),
          }),
        ),
      }),
      weights: z.looseObject({ source: z.string(), asOf: z.string() }),
      truncated: z.boolean(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const input = {
      projectId: args.projectId,
      from: args.from,
      to: args.to,
      engines: args.engines,
    };
    const [metrics, movers] = await Promise.all([
      loadAiVisibilityMetrics({ ...input, topic: args.topic }),
      loadAiVisibilityMovers(input),
    ]);
    const allRows = {
      engine: metrics.byEngine,
      topic: metrics.byTopic,
      prompt: metrics.byPrompt,
    }[args.groupBy];
    const truncated =
      args.groupBy === "prompt" && allRows.length > MAX_PROMPT_ROWS;
    const rows = allRows.slice();
    if (args.groupBy === "prompt") {
      rows.sort((a, b) => b.answers - a.answers);
      rows.length = Math.min(rows.length, MAX_PROMPT_ROWS);
    }

    const { overall } = metrics;
    const lines = [
      `AI visibility ${metrics.from} to ${metrics.to}: ${overall.visibility ?? "no"}% visibility, reach index ${overall.reachIndex ?? "n/a"}%, avg position ${overall.avgPosition ?? "n/a"}, citation rate ${overall.citationRate ?? "n/a"}% over ${overall.answers} answers from ${metrics.runs} runs (${metrics.excludedAnswers} failed answers excluded).`,
      `By ${args.groupBy}: ${rows.length} row${rows.length === 1 ? "" : "s"}${truncated ? ` (top ${MAX_PROMPT_ROWS} by answers)` : ""}.`,
      movers.eligible
        ? `${movers.movers.length} prompt movers vs the previous window.`
        : movers.reason === "no_previous_runs"
          ? "Movers need finished runs in the previous window."
          : "Movers need a window of at least 7 days.",
    ];
    lines.splice(
      2,
      0,
      rows.length > 0
        ? formatMcpTable(rows, ROW_COLUMNS)
        : "No answers in this window.",
    );
    if (movers.eligible && movers.movers.length > 0) {
      lines.push(formatMcpTable(movers.movers, MOVER_COLUMNS));
    }
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/ai-visibility?tab=overview`,
      ),
      structuredContent: {
        from: metrics.from,
        to: metrics.to,
        groupBy: args.groupBy,
        overall,
        rows,
        excludedAnswers: metrics.excludedAnswers,
        runs: metrics.runs,
        movers,
        weights: metrics.weights,
        truncated,
      },
    });
  }),
};
