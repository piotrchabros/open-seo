import { z } from "zod";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse, truncatePreview } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  GROWTH_ACTION_STATUSES,
  GROWTH_ACTION_TYPES,
  growthActionListSchema,
} from "@/types/schemas/growthActions";

const actionsPath = (projectId: string) => `/p/${projectId}/actions`;

const actionRowSchema = z.looseObject({
  id: z.string(),
  type: z.enum(GROWTH_ACTION_TYPES),
  status: z.enum(GROWTH_ACTION_STATUSES),
  title: z.string(),
  theme: z.string(),
  reason: z.string(),
  score: z.number().nullable(),
  stillDetected: z.boolean(),
  sourceNote: z.string().nullable(),
});

// ─── list_actions ────────────────────────────────────────────────────────────

const listInputSchema = {
  projectId: projectIdSchema,
  view: growthActionListSchema.shape.view.describe(
    "review: proposed actions grouped by theme. tasks: open, in progress, done and measured actions. Omit for all.",
  ),
  type: growthActionListSchema.shape.type.describe(
    "Only this kind of action. Omit for all.",
  ),
  status: growthActionListSchema.shape.status.describe(
    "Only this status. Replaces the status set of the view.",
  ),
  theme: growthActionListSchema.shape.theme.describe("Only this exact theme."),
  q: growthActionListSchema.shape.q.describe(
    "Case-insensitive search of title, theme and reason.",
  ),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .optional()
    .describe(
      "Omit for the first page. Use only a returned nextCursor for another page.",
    ),
} as const;

type ListArgs = z.infer<z.ZodObject<typeof listInputSchema>>;

export const listActionsTool = {
  name: "list_actions",
  config: {
    title: "List actions",
    description:
      "List a project's growth actions: the things worth doing next, from audits, schema recommendations, content and AI visibility, with status, theme, opportunity, effort and score, plus a count per status. Use an id with get_action. Listing first refreshes the actions from the project's latest data. Uses no credits.",
    inputSchema: listInputSchema,
    outputSchema: z.looseObject({
      actions: z.array(actionRowSchema),
      counts: z.looseObject({}),
      total: z.number(),
      nextCursor: z.string().nullable(),
      syncedAt: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    // Read-only for the caller; the sync it runs only refreshes derived state.
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: ListArgs, context) => {
    const { limit, cursor, ...filters } = args;
    const result = await GrowthActionService.listActions(filters);
    const offset = Number(cursor ?? 0);
    const total = result.actions.length;
    const actions = result.actions
      .slice(offset, offset + limit)
      .map((action) => ({ ...action, reason: truncatePreview(action.reason) }));
    const nextCursor = offset + limit < total ? String(offset + limit) : null;
    const countsText = Object.entries(result.counts)
      .map(([status, count]) => `${status}: ${count}`)
      .join(", ");
    const table =
      actions.length > 0
        ? formatMcpTable(actions, [
            { header: "ID", value: (a) => a.id },
            { header: "Type", value: (a) => a.type },
            { header: "Status", value: (a) => a.status },
            {
              header: "Title",
              value: (a) => a.title,
              format: truncatedCell(60),
            },
            { header: "Theme", value: (a) => a.theme },
            { header: "Opportunity", value: (a) => a.opportunity },
            { header: "Effort", value: (a) => a.effort },
            { header: "Score", value: (a) => a.score },
            {
              header: "Note",
              value: (a) => (a.stillDetected ? "Still detected" : a.sourceNote),
            },
          ])
        : "No actions match.";
    return mcpResponse({
      text: `Counts: ${countsText}. Showing ${actions.length} of ${total}.${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${table}`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        actionsPath(args.projectId),
      ),
      structuredContent: {
        actions,
        counts: result.counts,
        total,
        nextCursor,
        syncedAt: result.syncedAt,
      },
    });
  }),
};

// ─── get_action ──────────────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  actionId: z.string().min(1).describe("Action id returned by list_actions."),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

export const getActionTool = {
  name: "get_action",
  config: {
    title: "Get action",
    description:
      "Read one growth action in full: reason, steps, score factors, the findings it came from, its targets and evidence, its history, and nextStep, the tool to use next (generate_article or optimize_content for content work, or null). Refreshes the actions from the project's latest data first. Uses no credits.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      id: z.string(),
      type: z.enum(GROWTH_ACTION_TYPES),
      status: z.enum(GROWTH_ACTION_STATUSES),
      title: z.string(),
      steps: z.string(),
      sources: z.array(z.looseObject({ id: z.string() })),
      targets: z.array(z.looseObject({ id: z.string() })),
      evidence: z.array(z.looseObject({ id: z.string() })),
      events: z.array(z.looseObject({ id: z.string() })),
      nextStep: z
        .looseObject({
          kind: z.enum(GROWTH_ACTION_TYPES),
          tool: z.enum(["generate_article", "optimize_content"]).nullable(),
          effect: z.string(),
          requiresConfirmation: z.boolean(),
        })
        .nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const action = await GrowthActionService.getAction({
      projectId: args.projectId,
      actionId: args.actionId,
    });
    return mcpResponse({
      text: `${action.title} (${action.type}, ${action.status})\n\n${JSON.stringify(action, null, 2)}`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        actionsPath(args.projectId),
      ),
      structuredContent: action,
    });
  }),
};
