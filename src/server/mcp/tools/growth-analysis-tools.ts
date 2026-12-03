import { z } from "zod";
import { GrowthAnalysisService } from "@/server/features/growth-analysis/services/GrowthAnalysisService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  formatMcpTable,
  sectionTableBudget,
  truncatedCell,
} from "@/server/mcp/table";
import {
  ANALYSIS_INPUT_STATUSES,
  ANALYSIS_OUTCOMES,
  ANALYSIS_SOURCES,
  ANALYSIS_STATUSES,
  type GrowthAnalysisHistoryRow,
  type GrowthAnalysisResult,
} from "@/types/schemas/growthAnalysis";
import {
  ACTION_RETURN_REASONS,
  EFFORT_LEVELS,
} from "@/types/schemas/growthActions";

const actionsMeta = (
  context: Parameters<typeof buildProjectMeta>[0],
  projectId: string,
) =>
  buildProjectMeta(context, projectId, `/p/${projectId}/actions`, {
    tab: "analysis",
  });

// ─── run_growth_analysis ─────────────────────────────────────────────────────

const runInputSchema = {
  projectId: projectIdSchema,
  maxCostUsd: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "Omit to get the estimate only. To run, pass the estimate's costUsd (0 is valid) after the user confirms; refused if the current cost is higher.",
    ),
  resumeAnalysisId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Id of an interrupted analysis to continue instead of starting a new one. Also needs maxCostUsd; without it only the estimate is returned.",
    ),
} as const;

type RunArgs = z.infer<z.ZodObject<typeof runInputSchema>>;

export const runGrowthAnalysisTool = {
  name: "run_growth_analysis",
  config: {
    title: "Run growth analysis",
    description:
      "Analyze the data the project already has (AI visibility, Search Console, analytics, rankings, audits and more) and propose the actions worth doing next, with up to three top steps. Paid only for text written by a model, where available; it buys no third-party data, and without a model the estimate is 0 and the text comes from rules. Without maxCostUsd it only returns the estimate, an upper bound, and starts nothing. After the user confirms the price, call again with maxCostUsd set to the estimate's costUsd; a refusal means the cost rose, so call again without it. Pass resumeAnalysisId to continue an interrupted analysis under the same rule. The analysis runs in the background: read progress and results with get_growth_analysis. A second start while one is running is refused with the running id.",
    inputSchema: runInputSchema,
    outputSchema: z.looseObject({
      started: z.boolean(),
      analysisId: z.string().nullable(),
      estimate: z
        .looseObject({
          costUsd: z.number(),
          costCredits: z.number().nullable(),
          modelAvailable: z.boolean(),
          sources: z.array(z.enum(ANALYSIS_SOURCES)),
          missing: z.array(
            z.looseObject({
              source: z.enum(ANALYSIS_SOURCES),
              label: z.string(),
              adds: z.string(),
            }),
          ),
          activeAnalysisId: z.string().nullable(),
        })
        .nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: RunArgs, context) => {
    const { projectId, maxCostUsd, resumeAnalysisId } = args;
    const meta = actionsMeta(context, projectId);
    if (maxCostUsd === undefined) {
      const estimate = await GrowthAnalysisService.estimate(projectId);
      const credits =
        estimate.costCredits !== null
          ? ` (${estimate.costCredits} credits)`
          : "";
      const next = estimate.activeAnalysisId
        ? `Analysis ${estimate.activeAnalysisId} is already running; read it with get_growth_analysis.`
        : `Call again with maxCostUsd=${estimate.costUsd}${resumeAnalysisId ? ` and resumeAnalysisId=${resumeAnalysisId}` : ""} after the user confirms.`;
      const missing = estimate.missing
        .map((m) => `\n- ${m.label}: ${m.adds}`)
        .join("");
      return mcpResponse({
        text: `Estimate: up to $${estimate.costUsd}${credits}, ${estimate.modelAvailable ? "text written by a model" : "text from rules, no model call"}. Nothing was started. ${next}\n\nSources with data: ${estimate.sources.join(", ") || "none"}.${missing ? `\n\nMissing sources and what they would add:${missing}` : ""}`,
        meta,
        structuredContent: { started: false, analysisId: null, estimate },
      });
    }
    const customer = { ...context.billing, projectId };
    const { analysisId } = resumeAnalysisId
      ? await GrowthAnalysisService.resume({
          customer,
          analysisId: resumeAnalysisId,
          maxCostUsd,
        })
      : await GrowthAnalysisService.start({ customer, maxCostUsd });
    return mcpResponse({
      text: `${resumeAnalysisId ? "Resumed" : "Started"} growth analysis ${analysisId}. Read the status and result with get_growth_analysis.`,
      meta,
      structuredContent: { started: true, analysisId, estimate: null },
    });
  }),
};

// ─── get_growth_analysis ─────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  analysisId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Analysis id from run_growth_analysis or this tool's history. Omit for the newest analysis.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe("Pages history only: how many past analyses to return."),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .optional()
    .describe(
      "Pages history only. Omit for the first page. Use only a returned nextCursor for another page.",
    ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

const summaryRowSchema = z.looseObject({
  id: z.string(),
  status: z.enum(ANALYSIS_STATUSES),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  estimatedCostUsd: z.number(),
  actualCostUsd: z.number(),
  partialReason: z.string().nullable(),
  skipReason: z.string().nullable(),
  error: z.string().nullable(),
});

// Model calls cost fractions of a cent, which the default cell rounds to 0.
const usd = (value: number) => `$${value}`;

const historyTable = (history: GrowthAnalysisHistoryRow[]) =>
  formatMcpTable(
    history,
    [
      { header: "ID", value: (a) => a.id },
      { header: "Trigger", value: (a) => a.trigger },
      { header: "Status", value: (a) => a.status },
      {
        header: "Reason",
        value: (a) => a.partialReason ?? a.skipReason ?? a.error,
      },
      { header: "Data used", value: (a) => a.sourcesUsed.join(", ") || null },
      { header: "Created", value: (a) => a.createdAt },
      { header: "Completed", value: (a) => a.completedAt },
      { header: "Estimate", value: (a) => usd(a.estimatedCostUsd) },
      { header: "Cost", value: (a) => usd(a.actualCostUsd) },
    ],
    sectionTableBudget(2),
  );

const actionsTable = (actions: GrowthAnalysisResult["actions"]) =>
  formatMcpTable(actions, [
    { header: "Rank", value: (a) => a.rank },
    { header: "Top step", value: (a) => a.topStep },
    { header: "Action ID", value: (a) => a.actionId },
    { header: "Type", value: (a) => a.type },
    { header: "Status", value: (a) => a.status },
    { header: "Outcome", value: (a) => a.outcome },
    { header: "Title", value: (a) => a.title, format: truncatedCell(120) },
    { header: "Opportunity", value: (a) => a.opportunity },
    { header: "Score", value: (a) => a.score },
    { header: "Text", value: (a) => a.textSource },
  ]);

const inputsTable = (inputs: GrowthAnalysisResult["inputs"]) =>
  formatMcpTable(inputs, [
    { header: "Source", value: (i) => i.source },
    { header: "Name", value: (i) => i.label },
    { header: "Status", value: (i) => i.status },
    { header: "Rows", value: (i) => i.rowCount },
    { header: "From", value: (i) => i.fromDate },
    { header: "To", value: (i) => i.toDate },
    { header: "Adds", value: (i) => i.adds },
  ]);

function analysisText({ analysis, inputs, actions }: GrowthAnalysisResult) {
  const reason =
    analysis.partialReason ?? analysis.skipReason ?? analysis.error;
  const next =
    analysis.status === "queued" || analysis.status === "running"
      ? " Still in progress; read it again later."
      : analysis.status === "interrupted"
        ? ` Continue it with run_growth_analysis and resumeAnalysisId=${analysis.id}.`
        : "";
  return [
    `Analysis ${analysis.id}: ${analysis.status}${reason ? ` (${reason})` : ""}, created ${analysis.createdAt}. Cost ${usd(analysis.actualCostUsd)}, estimate ${usd(analysis.estimatedCostUsd)}, cap ${usd(analysis.capUsd)}.${next}`,
    analysis.summary
      ? `Summary (${analysis.summarySource}): ${analysis.summary}`
      : "No summary yet.",
    `Actions:\n${actions.length > 0 ? actionsTable(actions) : "None."}`,
    `Sources:\n${inputs.length > 0 ? inputsTable(inputs) : "None read yet."}`,
  ].join("\n\n");
}

export const getGrowthAnalysisTool = {
  name: "get_growth_analysis",
  config: {
    title: "Get growth analysis",
    description:
      "Read a growth analysis, the newest by default: status (queued, running, completed, partial, interrupted or skipped), cost, summary, ranked actions and data sources, plus the history of analyses, paged with limit and cursor (only history is paged). In actions, topStep numbers the steps to do first (null for the rest) and outcome says whether the action is new, returned or existing; read one with get_action, and accept or dismiss a proposed one with update_action. In inputs, status is used, empty, missing or failed, and adds says what the source contributes, so for a missing one what connecting it would add. summarySource and textSource say whether a rule or a model wrote the text. analysis is null when none has run yet; start one with run_growth_analysis. Uses no credits.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      analysis: summaryRowSchema
        .extend({
          capUsd: z.number(),
          summary: z.string().nullable(),
          summarySource: z.string().nullable(),
          startedAt: z.string().nullable(),
        })
        .nullable(),
      inputs: z.array(
        z.looseObject({
          source: z.enum(ANALYSIS_SOURCES),
          status: z.enum(ANALYSIS_INPUT_STATUSES),
          label: z.string(),
          adds: z.string(),
        }),
      ),
      actions: z.array(
        z.looseObject({
          actionId: z.string(),
          rank: z.number(),
          topStep: z.number().nullable(),
          outcome: z.enum(ANALYSIS_OUTCOMES),
          title: z.string(),
          score: z.number(),
          reason: z.string(),
          effort: z.enum(EFFORT_LEVELS),
          smallSample: z.boolean(),
          returnReason: z.enum(ACTION_RETURN_REASONS).nullable(),
        }),
      ),
      history: z.array(
        summaryRowSchema.extend({
          sourcesUsed: z.array(z.enum(ANALYSIS_SOURCES)),
        }),
      ),
      historyTotal: z.number(),
      nextCursor: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    // Read-only for the caller; reading only marks a dead run as interrupted.
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const { projectId, analysisId, limit, cursor } = args;
    const meta = actionsMeta(context, projectId);
    // An unknown analysisId throws NOT_FOUND; null means no analysis has run.
    const result = await GrowthAnalysisService.get(projectId, analysisId);
    if (!result) {
      return mcpResponse({
        text: "No growth analysis has run for this project yet. Get an estimate with run_growth_analysis.",
        meta,
        structuredContent: {
          analysis: null,
          inputs: [],
          actions: [],
          history: [],
          historyTotal: 0,
          nextCursor: null,
        },
      });
    }
    const all = await GrowthAnalysisService.list(projectId);
    const offset = Number(cursor ?? 0);
    const history = all.slice(offset, offset + limit);
    const historyTotal = all.length;
    const nextCursor =
      offset + limit < historyTotal ? String(offset + limit) : null;
    return mcpResponse({
      text: `${analysisText(result)}\n\nHistory (showing ${history.length} of ${historyTotal}.${nextCursor ? ` Next cursor ${nextCursor}.` : ""}):\n${historyTable(history)}`,
      meta,
      structuredContent: { ...result, history, historyTotal, nextCursor },
    });
  }),
};
