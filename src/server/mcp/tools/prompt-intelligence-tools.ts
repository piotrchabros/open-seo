import { sort } from "remeda";
import { z } from "zod";
import { PromptIntelligenceService } from "@/server/features/prompt-intelligence/services/PromptIntelligenceService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import { AI_PROMPT_LIMIT } from "@/shared/ai-visibility";
import {
  FUNNEL_STAGE_LABELS,
  FUNNEL_STAGES,
  HEALTH_FACTORS,
  PROMPT_FIT,
  PROMPT_HEALTH,
} from "@/shared/prompt-intelligence";
import {
  bulkPromptActionSchema,
  overridePromptClassificationSchema,
  promptIntelligenceInputSchema,
} from "@/types/schemas/promptIntelligence";

const MAX_PROMPT_ROWS = 100;

const { from, to, engines, tag, priority, health, archived } =
  promptIntelligenceInputSchema.shape;

const getInputSchema = {
  projectId: projectIdSchema,
  from: from.describe("First UTC day of the window, YYYY-MM-DD (inclusive)."),
  to: to.describe("Last UTC day of the window, YYYY-MM-DD (inclusive)."),
  engines: engines.describe(
    "Limit prompt metrics to these AI engines. Omit to include every engine.",
  ),
  tag: tag.describe("Only list prompts with this tag. Omit for all."),
  priority: priority.describe(
    "Only list prompts with this business priority (1 = very low, 5 = very high).",
  ),
  health: health.describe("Only list prompts with this health rating."),
  archived: archived.describe(
    "List archived prompts instead of monitored ones. Defaults to false.",
  ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

const overrideShape = overridePromptClassificationSchema.shape;

const updateInputSchema = {
  projectId: projectIdSchema,
  promptId: overrideShape.promptId.describe(
    "ID of the prompt to change, from get_prompt_intelligence.",
  ),
  priority: overrideShape.priority.describe(
    "New business priority, 1 (very low) to 5 (very high). Omit to leave unchanged.",
  ),
  funnelStage: overrideShape.funnelStage.describe(
    "New funnel stage. Omit to leave unchanged.",
  ),
} as const;

type UpdateArgs = z.infer<z.ZodObject<typeof updateInputSchema>>;

const classificationSchema = z.looseObject({
  health: z.enum(PROMPT_HEALTH),
  healthFactor: z.enum(HEALTH_FACTORS).nullable(),
  fit: z.enum(PROMPT_FIT),
  classifiedAt: z.string(),
  stale: z.boolean(),
});

const priorityShape = {
  priority: z.number().nullable(),
  prioritySource: z.enum(["ai", "user"]).nullable(),
  funnelStage: z.enum(FUNNEL_STAGES).nullable(),
  funnelSource: z.enum(["ai", "user"]).nullable(),
};

const stageCountsSchema = z.looseObject({
  awareness: z.number(),
  consideration: z.number(),
  comparison: z.number(),
  decision: z.number(),
});

export const getPromptIntelligenceTool = {
  name: "get_prompt_intelligence",
  config: {
    title: "Get prompt intelligence",
    description:
      "Read AI-rated insight for a project's tracked AI visibility prompts: business priority (1-5), health (healthy, average, weak, with the limiting factor), fit to the business, and funnel stage (awareness, consideration, comparison, decision), next to each prompt's visibility, citations and average position for a date window. Also returns a summary, a topic by funnel stage coverage matrix, and the least covered funnel stage, computed over all unarchived prompts. The tag, priority and health filters only narrow the prompt list. Prompts are sorted by priority, highest first, unrated last, and capped at 100 (truncated says so). Ratings are produced by an AI model after prompts are saved; when ratingsAvailable is false the project has no AI model key and prompts stay unrated. Use it to decide which prompts matter most and which funnel stage needs more prompts. Uses no credits. To change a rating, use update_prompt_classification.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      ratingsAvailable: z.boolean(),
      summary: z.looseObject({
        priority: z.number().nullable(),
        health: z.looseObject({
          healthy: z.number(),
          average: z.number(),
          weak: z.number(),
          topFactor: z.enum(HEALTH_FACTORS).nullable(),
        }),
        fit: z.looseObject({
          fits: z.number(),
          partial: z.number(),
          off_profile: z.number(),
        }),
        count: z.number(),
        awaiting: z.number(),
      }),
      funnel: z.record(z.string(), stageCountsSchema),
      leastCoveredStage: z.enum(FUNNEL_STAGES).nullable(),
      prompts: z.array(
        z.looseObject({
          promptId: z.string(),
          text: z.string(),
          topic: z.string(),
          paused: z.boolean(),
          archived: z.boolean(),
          classification: classificationSchema.nullable(),
          ...priorityShape,
          answers: z.number(),
          visibility: z.number().nullable(),
          citations: z.number(),
          citationRate: z.number().nullable(),
          avgPosition: z.number().nullable(),
        }),
      ),
      truncated: z.boolean(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const result = await PromptIntelligenceService.getPromptIntelligence(args);
    const sorted = sort(
      result.prompts,
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );
    const truncated = sorted.length > MAX_PROMPT_ROWS;
    const prompts = sorted.slice(0, MAX_PROMPT_ROWS);

    const { summary } = result;
    const lines = [
      `${summary.count} unarchived prompt${summary.count === 1 ? "" : "s"}: ${summary.health.healthy} healthy, ${summary.health.average} average, ${summary.health.weak} weak; ${summary.awaiting} awaiting a rating.`,
      result.leastCoveredStage
        ? `Least covered funnel stage: ${FUNNEL_STAGE_LABELS[result.leastCoveredStage]}.`
        : "No funnel coverage data yet.",
      `Listing ${prompts.length} prompt${prompts.length === 1 ? "" : "s"}${truncated ? ` (top ${MAX_PROMPT_ROWS} by priority)` : ""}.`,
      ...(result.ratingsAvailable
        ? []
        : [
            "Ratings need an AI model key. Add an OpenRouter API key so prompts can be rated.",
          ]),
      prompts.length > 0
        ? formatMcpTable(prompts, [
            { header: "ID", value: (p) => p.promptId },
            {
              header: "Prompt",
              value: (p) => p.text,
              format: truncatedCell(60),
            },
            {
              header: "Topic",
              value: (p) => p.topic,
              format: truncatedCell(30),
            },
            {
              header: "Priority",
              value: (p) =>
                p.priority === null
                  ? null
                  : `${p.priority}${p.prioritySource ? ` (${p.prioritySource})` : ""}`,
            },
            {
              header: "Funnel stage",
              value: (p) =>
                p.funnelStage ? FUNNEL_STAGE_LABELS[p.funnelStage] : null,
            },
            {
              header: "Health",
              value: (p) =>
                p.classification
                  ? `${p.classification.health}${p.classification.healthFactor ? ` (${p.classification.healthFactor})` : ""}`
                  : null,
            },
            { header: "Visibility %", value: (p) => p.visibility },
            { header: "Citations", value: (p) => p.citations },
          ])
        : "No prompts match these filters.",
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/prompt-intelligence`,
      ),
      structuredContent: { ...result, prompts, truncated },
    });
  }),
};

export const updatePromptClassificationTool = {
  name: "update_prompt_classification",
  config: {
    title: "Update prompt classification",
    description:
      "Override the AI-assigned business priority (1-5) and/or funnel stage of one tracked AI visibility prompt. Set at least one. An override marks that field as set by the user, and it survives later re-rating: the AI will not overwrite it. Works on prompts that are not rated yet. Returns the prompt's resulting priority and funnel stage, each with its source. Does not delete or re-run anything and uses no credits.",
    inputSchema: updateInputSchema,
    outputSchema: z.looseObject({
      promptId: z.string(),
      ...priorityShape,
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: UpdateArgs, context) => {
    const result = await PromptIntelligenceService.overrideClassification(args);
    const priorityText =
      result.priority === null
        ? "not set"
        : `${result.priority} (${result.prioritySource})`;
    const stageText =
      result.funnelStage === null
        ? "not set"
        : `${FUNNEL_STAGE_LABELS[result.funnelStage]} (${result.funnelSource})`;
    return mcpResponse({
      text: `Updated prompt ${args.promptId}: priority ${priorityText}, funnel stage ${stageText}.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/prompt-intelligence`,
      ),
      structuredContent: { promptId: args.promptId, ...result },
    });
  }),
};

const manageInputSchema = {
  projectId: projectIdSchema,
  action: bulkPromptActionSchema.shape.action.describe(
    "archive | restore | delete (permanent; only archived prompts can be deleted)",
  ),
  promptIds: bulkPromptActionSchema.shape.promptIds.describe(
    `Prompt ids from get_prompt_intelligence or get_ai_visibility_tracker (up to ${AI_PROMPT_LIMIT}).`,
  ),
} as const;

type ManageArgs = z.infer<z.ZodObject<typeof manageInputSchema>>;

export const managePromptsTool = {
  name: "manage_prompts",
  config: {
    title: "Archive, restore or delete prompts",
    description:
      "Archive, restore or permanently delete tracked AI visibility prompts in bulk. delete removes the prompts and their answer history permanently and is refused unless every selected prompt is archived. archive is the same as archivePromptIds on save_ai_visibility_tracker. restore returns archived prompts to tracking and may start paid rating of prompts that are not rated yet. Returns how many prompts were affected and how many were skipped.",
    inputSchema: manageInputSchema,
    outputSchema: z.looseObject({
      action: z.enum(["archive", "restore", "delete"]),
      affected: z.number(),
      skipped: z.number(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: ManageArgs, context) => {
    const { projectId, promptIds, action } = args;
    const result = await PromptIntelligenceService.bulkAction(
      { projectId, promptIds, action },
      context.billing,
    );
    return mcpResponse({
      text: `${action}: ${result.affected} prompt${result.affected === 1 ? "" : "s"} affected, ${result.skipped} skipped.`,
      meta: buildProjectMeta(
        context,
        projectId,
        `/p/${projectId}/prompt-intelligence`,
      ),
      structuredContent: { action, ...result },
    });
  }),
};

const rateInputSchema = { projectId: projectIdSchema } as const;

type RateArgs = z.infer<z.ZodObject<typeof rateInputSchema>>;

export const ratePromptsNowTool = {
  name: "rate_prompts_now",
  config: {
    title: "Rate unrated prompts now",
    description:
      "Rate the project's unrated AI visibility prompts (priority, funnel stage, fit) with an AI model. Uses credits, billed as used, and runs in the background; poll get_prompt_intelligence to see ratings appear. started: false with retryAfter set means a rating job is already running; it also rates prompts added since it started. If prompts stay unrated, retry after retryAfter (ISO time). started: false with retryAfter null means no prompts are waiting to be rated.",
    inputSchema: rateInputSchema,
    outputSchema: z.looseObject({
      started: z.boolean(),
      retryAfter: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: RateArgs, context) => {
    const { projectId } = args;
    const result = await PromptIntelligenceService.rateAwaitingPrompts(
      { projectId },
      context.billing,
    );
    return mcpResponse({
      text: result.started
        ? "Started rating unrated prompts in the background. Poll get_prompt_intelligence for results."
        : result.retryAfter
          ? `A rating job is already running and will also rate prompts added since it started. If prompts are still unrated, retry after ${result.retryAfter}.`
          : "Nothing started: no prompts are waiting to be rated.",
      meta: buildProjectMeta(
        context,
        projectId,
        `/p/${projectId}/prompt-intelligence`,
      ),
      structuredContent: result,
    });
  }),
};
