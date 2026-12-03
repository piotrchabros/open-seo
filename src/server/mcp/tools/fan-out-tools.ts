import { z } from "zod";
import { getFanOutQueries } from "@/server/features/ai-visibility/services/aiFanOut";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import { fanOutListSchema, fanOutQuerySchema } from "@/types/schemas/fanOut";

// ─── get_fan_out_queries ─────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  ...fanOutListSchema.shape,
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .optional()
    .describe(
      "Omit for the first page. Use only a returned nextCursor for another page.",
    ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

export const getFanOutQueriesTool = {
  name: "get_fan_out_queries",
  config: {
    title: "Get fan-out queries",
    description:
      "List the searches AI engines ran behind tracked prompt answers (fan-out queries), with the prompt, engine, number of answers and last date, plus per-engine coverage: how many answers listed queries out of how many were answered. A null collected count means the engine provides none or has no answers, not zero. Rows only cover engines that provide queries. Filter by engine, promptId, from and to (YYYY-MM-DD, UTC), search with q, sort by answers, lastSeen or query. On large projects pass from to keep the list short. To add a query to the content plan, pass its text as query to add_fan_out_query. Uses no credits.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      coverage: z.array(
        z.looseObject({
          engine: z.string(),
          supported: z.boolean(),
          collected: z.number().nullable(),
          answered: z.number(),
        }),
      ),
      rows: z.array(
        z.looseObject({
          query: z.string(),
          prompt: z.string(),
          engine: z.string(),
          answers: z.number(),
          lastSeenAt: z.string(),
        }),
      ),
      total: z.number(),
      nextCursor: z.string().nullable(),
      collectionStartedAt: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const { limit, cursor, ...input } = args;
    const result = await getFanOutQueries(input);
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/ai-visibility/fan-out`,
    );
    const offset = Number(cursor ?? 0);
    const total = result.rows.length;
    const rows = result.rows.slice(offset, offset + limit);
    const nextCursor = offset + limit < total ? String(offset + limit) : null;
    const coverage = result.coverage
      .map((c) => {
        if (!c.supported) return `${c.engine}: does not provide queries`;
        if (c.answered === 0) return `${c.engine}: no answers in this period`;
        if (c.collected === 0)
          return `${c.engine}: not collected (0 of ${c.answered} answers)`;
        return `${c.engine}: ${c.collected} of ${c.answered} answers`;
      })
      .join("; ");
    const started = result.collectionStartedAt
      ? `Collection started ${result.collectionStartedAt.slice(0, 10)}.`
      : "Not collected yet.";
    const table =
      rows.length > 0
        ? formatMcpTable(rows, [
            // Not truncated: add_fan_out_query needs the exact text.
            { header: "Query", value: (r) => r.query },
            {
              header: "Prompt",
              value: (r) => r.prompt,
              format: truncatedCell(60),
            },
            { header: "Engine", value: (r) => r.engine },
            { header: "Answers", value: (r) => r.answers },
            { header: "Last date", value: (r) => r.lastSeenAt.slice(0, 10) },
            { header: "Topic", value: (r) => r.topic?.name ?? null },
          ])
        : "No fan-out queries match.";
    return mcpResponse({
      text: `Coverage: ${coverage}. ${started} Showing ${rows.length} of ${total} queries.${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${table}`,
      meta,
      structuredContent: {
        coverage: result.coverage,
        rows,
        total,
        nextCursor,
        collectionStartedAt: result.collectionStartedAt,
      },
    });
  }),
};

// ─── add_fan_out_query ───────────────────────────────────────────────────────

const addInputSchema = {
  projectId: projectIdSchema,
  query: fanOutQuerySchema.describe(
    "A query text from get_fan_out_queries; only collected queries are accepted.",
  ),
} as const;

type AddArgs = z.infer<z.ZodObject<typeof addInputSchema>>;

export const addFanOutQueryTool = {
  name: "add_fan_out_query",
  config: {
    title: "Add fan-out query to the plan",
    description:
      "Add a fan-out query from get_fan_out_queries to the content plan: it joins a matching content topic or opens a new one. Only queries collected for this project are accepted. Refused while topics are being built. Does not touch the calendar or spend credits. A query already in a topic returns that topic with alreadyAdded true; one in a rejected topic stays there. Read the topic with get_content_topics.",
    inputSchema: addInputSchema,
    outputSchema: z.looseObject({
      topicId: z.string(),
      alreadyAdded: z.boolean(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: AddArgs, context) => {
    const result = await ContentTopicService.addFanOutQuery(args);
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/content`,
      { tab: "topics" },
    );
    return mcpResponse({
      text: result.alreadyAdded
        ? `Already in content topic ${result.topicId}.`
        : `Added to content topic ${result.topicId}. Read it with get_content_topics.`,
      meta,
      structuredContent: result,
    });
  }),
};
