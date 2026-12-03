import { z } from "zod";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { AppError } from "@/server/lib/errors";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse, truncatePreview } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  GROWTH_ACTION_STATUSES,
  GROWTH_ACTION_TYPES,
  RECHECK_OUTCOMES,
  RECHECK_STATUSES,
  USER_ACTION_STATUSES,
  growthActionCreateSchema,
  growthActionListSchema,
  growthActionPatchSchema,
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
      "Read one growth action in full: reason, steps, score factors, the findings it came from, its targets and evidence, its history, nextStep, and recheck. nextStep says what to do next: tool is the tool to use (generate_article or optimize_content, called with this action's id as actionId; run_action_step with the given step; or null when no tool can do it), and details holds what the step works on, such as the affected pages. recheck is the latest re-check: status is queued or running while it is live, so read the action again until it is null, then outcome (resolved, still_detected or failed) and message give the result. A done or measured action also has its baseline: the values before completion (searchFinalizedAt null means Search Console values are provisional; a null value means no data). Refreshes the actions from the project's latest data first. Uses no credits.",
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
      baseline: z
        .looseObject({
          doneAt: z.string(),
          searchFinalizedAt: z.string().nullable(),
          values: z.array(
            z.looseObject({
              targetLabel: z.string(),
              metric: z.string(),
              weeks: z.number(),
              beforeValue: z.number().nullable(),
              beforeSample: z.number().nullable(),
            }),
          ),
        })
        .nullable(),
      recheck: z.looseObject({
        status: z.enum(RECHECK_STATUSES).nullable(),
        outcome: z.enum(RECHECK_OUTCOMES).nullable(),
        message: z.string().nullable(),
        startedAt: z.string().nullable(),
        checkedAt: z.string().nullable(),
      }),
      nextStep: z
        .looseObject({
          kind: z.enum(GROWTH_ACTION_TYPES),
          tool: z
            .enum(["generate_article", "optimize_content", "run_action_step"])
            .nullable(),
          step: z.enum(["recheck", "submit_indexing"]).nullable(),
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

// ─── create_action ───────────────────────────────────────────────────────────

const createFields = growthActionCreateSchema.shape;

const createInputSchema = {
  projectId: projectIdSchema,
  type: createFields.type.describe("Kind of work."),
  title: createFields.title.describe("What to do, in one line."),
  theme: createFields.theme.describe(
    "Group to show it under. Omit for the prompt's topic or a default for the type.",
  ),
  reason: createFields.reason.describe("Why it is worth doing."),
  steps: createFields.steps.describe("How to do it."),
  opportunity: createFields.opportunity.describe("Expected benefit."),
  effort: createFields.effort.describe("Expected work."),
  assigneeUserId: createFields.assigneeUserId.describe(
    "User id of an organization member.",
  ),
  dueDate: createFields.dueDate.describe("YYYY-MM-DD."),
  targets: createFields.targets.describe(
    "What the action is about: tracked prompts by id, page URLs (http or https) or keywords.",
  ),
} as const;

type CreateArgs = z.infer<z.ZodObject<typeof createInputSchema>>;

export const createActionTool = {
  name: "create_action",
  config: {
    title: "Create action",
    description:
      "Add your own growth action to a project. It starts as open. Set opportunity and effort yourself. If the project already has an action for the same work (a content action for one prompt, or an optimize, indexing or outreach action for one page), nothing is created or changed: you get that action's id with alreadyExists true, so read it with get_action. Only records the task; it starts no work. Uses no credits.",
    inputSchema: createInputSchema,
    outputSchema: z.looseObject({
      actionId: z.string(),
      alreadyExists: z.boolean(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: CreateArgs, context) => {
    const result = await GrowthActionService.createAction({
      ...args,
      organizationId: context.auth.organizationId,
      actor: mcpActor(context.auth),
    });
    return mcpResponse({
      text: result.alreadyExists
        ? `Action ${result.actionId} already covers this. Nothing was created or changed.`
        : `Created action ${result.actionId}.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        actionsPath(args.projectId),
      ),
      structuredContent: result,
    });
  }),
};

// ─── update_action ───────────────────────────────────────────────────────────

const updateInputSchema = {
  projectId: projectIdSchema,
  actionId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Action id returned by list_actions. Pass exactly one of actionId or actionIds.",
    ),
  actionIds: z
    .array(z.string().min(1))
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Action ids to give the same change. Pass exactly one of actionId or actionIds.",
    ),
  status: z
    .enum(USER_ACTION_STATUSES)
    .optional()
    .describe(
      "New status. A proposed action can only become open (kept) or dismissed. Pass status, patch or both.",
    ),
  patch: growthActionPatchSchema
    .optional()
    .describe(
      "Fields to change, at least one. dueDate is YYYY-MM-DD; null clears dueDate, assigneeUserId or draftMarkdown. draftMarkdown is the message of an outreach action (nothing is sent); with it, the whole patch skips actions of other types. targets adds prompts (by id), page URLs or keywords to one action that has none; with several actions, or one that already has targets, the call fails and nothing changes. Pass status, patch or both.",
    ),
} as const;

type UpdateArgs = z.infer<z.ZodObject<typeof updateInputSchema>>;

export const updateActionTool = {
  name: "update_action",
  config: {
    title: "Update action",
    description:
      "Change the status or fields of one or up to 100 growth actions. Pass exactly one of actionId or actionIds, and status, patch or both. The patch is applied first, then the status. Set in_progress when you start, done when the work is finished, dismissed to reject it, and open to keep a proposed action or reopen a finished or dismissed one. done, dismissed and reopening also update the content or schema recommendations the action came from. For schema work, done means the markup is deployed and awaiting a re-check; it starts no check. Returns changed (ids) and skipped (id and reason). A status change that is not allowed is listed in skipped without failing the rest; if its patch was still applied, the reason says so. Uses no credits.",
    inputSchema: updateInputSchema,
    outputSchema: z.looseObject({
      changed: z.array(z.string()),
      skipped: z.array(
        z.looseObject({ actionId: z.string(), reason: z.string() }),
      ),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: UpdateArgs, context) => {
    const { projectId, actionId, actionIds, status, patch } = args;
    if ((actionId === undefined) === (actionIds === undefined)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of actionId or actionIds.",
      );
    }
    if (!status && !patch) {
      throw new AppError("VALIDATION_ERROR", "Provide status, patch or both.");
    }
    const ids = [...new Set(actionIds ?? (actionId ? [actionId] : []))];

    const skipped = patch
      ? (
          await GrowthActionService.updateAction({
            projectId,
            organizationId: context.auth.organizationId,
            actionIds: ids,
            patch,
          })
        ).skipped
      : [];
    if (status) {
      // An action the patch skipped is already listed.
      const patchSkipped = new Set(skipped.map((row) => row.actionId));
      const result = await GrowthActionService.changeStatus({
        projectId,
        actionIds: ids.filter((id) => !patchSkipped.has(id)),
        to: status,
        actor: mcpActor(context.auth),
      });
      skipped.push(
        ...result.skipped.map((row) => ({
          actionId: row.actionId,
          reason: patch
            ? `The patch was applied, but the status was not changed: ${row.reason}`
            : row.reason,
        })),
      );
    }

    const skippedIds = new Set(skipped.map((row) => row.actionId));
    const changed = ids.filter((id) => !skippedIds.has(id));
    return mcpResponse({
      text: [
        `Changed ${changed.length}, skipped ${skipped.length}.`,
        ...changed.map((id) => `Changed ${id}`),
        ...skipped.map((row) => `Skipped ${row.actionId}: ${row.reason}`),
      ].join("\n"),
      meta: buildProjectMeta(context, projectId, actionsPath(projectId)),
      structuredContent: { changed, skipped },
    });
  }),
};
