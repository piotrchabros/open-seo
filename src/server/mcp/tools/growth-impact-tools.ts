import { z } from "zod";
import { ImpactService } from "@/server/features/growth-actions/services/ImpactService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  IMPACT_METRICS,
  MEASUREMENT_REASONS,
  MEASUREMENT_STATUSES,
} from "@/types/schemas/growthActions";

type ImpactRow = Awaited<
  ReturnType<typeof ImpactService.listImpact>
>["rows"][number];

/** One checkpoint as text; null stays "null", so it never reads as 0. */
function checkpointText(row: ImpactRow, weeks: number): string | null {
  const c = row.checkpoints.find((checkpoint) => checkpoint.weeks === weeks);
  if (!c) return null;
  const before = `before ${c.beforeValue} (n=${c.beforeSample})`;
  const reason = c.reason ? `, ${c.reason}` : "";
  if (c.status === "pending") {
    return `pending, due ${c.dueAt.slice(0, 10)}${reason}, ${before}`;
  }
  return `${c.status}${reason}, ${before}, after ${c.afterValue} (n=${c.afterSample}), change ${c.change}`;
}

const inputSchema = {
  projectId: projectIdSchema,
  actionId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Action id returned by list_actions. Omit for all completed actions.",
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

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

export const getActionImpactTool = {
  name: "get_action_impact",
  config: {
    title: "Get action impact",
    description:
      "Read the change after completed growth actions: values over equal periods before and after completion, at 2, 4 and 8 weeks, per target and metric. This is the change after the action, not proof that the action caused it. ai_visibility and ai_citation_rate are percentages (change in points); for gsc_position and rank_position a lower number is better. Each checkpoint is pending (not due or not read yet), compared, or not_enough_data with a reason. change is after minus before, or null when not compared or a value is missing. metric null: the action has no linked prompt, page or keyword, so there is nothing to compare. A null value is never 0: rank_position null with a sample above 0 means the checks did not find the site; Search Console null with sample 0 means no impressions; otherwise there is no data. provisional true means the Search Console values before completion are not final. supersededAt set means an earlier completion of an action that was completed again. Reads stored values only and uses no credits.",
    inputSchema,
    outputSchema: z.looseObject({
      rows: z.array(
        z.looseObject({
          baselineId: z.string(),
          actionId: z.string(),
          actionTitle: z.string(),
          doneAt: z.string(),
          supersededAt: z.string().nullable(),
          provisional: z.boolean(),
          targetLabel: z.string(),
          targetRemoved: z.boolean(),
          metric: z.enum(IMPACT_METRICS).nullable(),
          checkpoints: z.array(
            z.looseObject({
              weeks: z.number(),
              status: z.enum(MEASUREMENT_STATUSES),
              reason: z.enum(MEASUREMENT_REASONS).nullable(),
              dueAt: z.string(),
              beforeValue: z.number().nullable(),
              beforeSample: z.number().nullable(),
              afterValue: z.number().nullable(),
              afterSample: z.number().nullable(),
              change: z.number().nullable(),
            }),
          ),
        }),
      ),
      total: z.number(),
      nextCursor: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const { projectId, actionId, limit, cursor } = args;
    const result = await ImpactService.listImpact({ projectId, actionId });
    const offset = Number(cursor ?? 0);
    const total = result.rows.length;
    const rows = result.rows.slice(offset, offset + limit);
    const nextCursor = offset + limit < total ? String(offset + limit) : null;
    const table =
      rows.length > 0
        ? formatMcpTable(rows, [
            { header: "Action ID", value: (r) => r.actionId },
            {
              header: "Action",
              value: (r) => r.actionTitle,
              format: truncatedCell(40),
            },
            { header: "Done", value: (r) => r.doneAt.slice(0, 10) },
            {
              header: "Target",
              value: (r) => r.targetLabel,
              format: truncatedCell(60),
            },
            { header: "Metric", value: (r) => r.metric },
            { header: "2 weeks", value: (r) => checkpointText(r, 2) },
            { header: "4 weeks", value: (r) => checkpointText(r, 4) },
            { header: "8 weeks", value: (r) => checkpointText(r, 8) },
            {
              header: "Note",
              value: (r) =>
                [
                  r.provisional ? "provisional" : null,
                  r.targetRemoved ? "target removed" : null,
                  r.supersededAt ? "earlier completion" : null,
                ]
                  .filter((note) => note !== null)
                  .join(", "),
            },
          ])
        : "No measurements. They appear once an action is done.";
    return mcpResponse({
      text: `Change after the action, not proof of cause. Showing ${rows.length} of ${total}.${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${table}`,
      meta: buildProjectMeta(context, projectId, `/p/${projectId}/actions`, {
        tab: "impact",
        actionId,
      }),
      structuredContent: { rows, total, nextCursor },
    });
  }),
};
