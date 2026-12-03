import { z } from "zod";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  contentTopicActionSchema,
  contentTopicListSchema,
} from "@/types/schemas/contentPlan";

const contentPath = (projectId: string) => `/p/${projectId}/content`;
const topicsTab = { tab: "topics" } as const;

// ─── build_content_topics ────────────────────────────────────────────────────

const buildInputSchema = {
  projectId: projectIdSchema,
  maxCostUsd: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "Omit to get the estimate only. To build, pass the estimate's costUsd after the user confirms; refused if the current cost is higher.",
    ),
} as const;

type BuildArgs = z.infer<z.ZodObject<typeof buildInputSchema>>;

export const buildContentTopicsTool = {
  name: "build_content_topics",
  config: {
    title: "Build content topics",
    description:
      "Group the project's keywords into content topics: Search Console queries, saved and research keywords and competitor keywords, each topic scored with a recommendation (new page, optimize or skip). Paid: DataForSEO keyword data and, where available, topic grouping by a model use credits. Without maxCostUsd it only returns the estimate, an upper bound. After the user confirms the price, call again with maxCostUsd set to the estimate's costUsd; a refusal means the cost rose, so call again without it. The build runs in the background: read progress and results with get_content_topics (its build field). A second start while one is running is refused.",
    inputSchema: buildInputSchema,
    outputSchema: z.looseObject({
      started: z.boolean(),
      buildId: z.string().nullable(),
      estimate: z
        .looseObject({
          costUsd: z.number(),
          costCredits: z.number().nullable(),
          dataCostUsd: z.number(),
          modelCostUsd: z.number(),
          freshKeywords: z.number(),
          staleKeywords: z.number(),
          competitors: z.array(z.string()),
          groupingMode: z.string(),
          missing: z.array(z.string()),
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
  handler: withMcpProjectAuth(async (args: BuildArgs, context) => {
    const meta = buildProjectMeta(
      context,
      args.projectId,
      contentPath(args.projectId),
      topicsTab,
    );
    if (args.maxCostUsd === undefined) {
      const estimate = await ContentTopicService.estimateBuild(args.projectId);
      const credits =
        estimate.costCredits !== null
          ? ` (${estimate.costCredits} credits)`
          : "";
      return mcpResponse({
        text: `Estimate: up to $${estimate.costUsd}${credits}, ${estimate.groupingMode} grouping, ${estimate.freshKeywords} keywords with current data, ${estimate.staleKeywords} to refresh, ${estimate.competitors.length} competitors. Call again with maxCostUsd=${estimate.costUsd} after the user confirms.${estimate.missing.length > 0 ? ` Missing: ${estimate.missing.join(", ")}.` : ""}`,
        meta,
        structuredContent: { started: false, buildId: null, estimate },
      });
    }
    const { buildId } = await ContentTopicService.startBuild({
      customer: { ...context.billing, projectId: args.projectId },
      maxCostUsd: args.maxCostUsd,
    });
    return mcpResponse({
      text: `Started content topic build ${buildId}. Read the result with get_content_topics; its build field shows the status.`,
      meta,
      structuredContent: { started: true, buildId, estimate: null },
    });
  }),
};

// ─── get_content_topics ──────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  ...contentTopicListSchema.shape,
  topicId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Topic id from this tool's list. Returns that topic with its keywords, pages, cannibalization, prompts and brief; the filters are ignored.",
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

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

const topicRowSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  recommendation: z.string(),
  score: z.number(),
});

export const getContentTopicsTool = {
  name: "get_content_topics",
  config: {
    title: "Get content topics",
    description:
      "Read the project's content topics from the latest build: each with recommendation (new_page, optimize or skip), score, main keyword, search volume, difficulty and Search Console clicks; plus keywords set aside (brands, off-offer), the latest build's status and cost, and what data is missing. Pass topicId for one topic in full, with its keywords, pages, cannibalization, related prompts and a writing brief. A null value means no data, not zero. Build topics first with build_content_topics. Uses no credits.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      topics: z.array(topicRowSchema).optional(),
      total: z.number().optional(),
      nextCursor: z.string().nullable().optional(),
      setAside: z.array(z.looseObject({ keyword: z.string() })).optional(),
      setAsideTotal: z.number().optional(),
      market: z
        .looseObject({ locationCode: z.number(), languageCode: z.string() })
        .optional(),
      searchPeriod: z
        .looseObject({ from: z.string().nullable(), to: z.string().nullable() })
        .optional(),
      build: z.looseObject({}).nullable().optional(),
      missing: z.array(z.string()).optional(),
      detail: z.looseObject({ topic: topicRowSchema }).optional(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const { projectId, topicId, limit, cursor, ...filters } = args;
    const meta = buildProjectMeta(
      context,
      projectId,
      contentPath(projectId),
      topicsTab,
    );
    if (topicId) {
      const detail = await ContentTopicService.getTopic({
        projectId,
        organizationId: context.auth.organizationId,
        topicId,
      });
      return mcpResponse({
        text: `${detail.topic.name}: ${detail.topic.recommendation}, score ${detail.topic.score}, ${detail.keywords.length} keywords.\n\n${detail.brief.markdown}`,
        meta,
        structuredContent: { detail },
      });
    }
    const result = await ContentTopicService.getTopics({
      projectId,
      ...filters,
    });
    const offset = Number(cursor ?? 0);
    const total = result.topics.length;
    const topics = result.topics.slice(offset, offset + limit);
    const nextCursor = offset + limit < total ? String(offset + limit) : null;
    const setAside = result.setAside.slice(0, limit);
    const table =
      topics.length > 0
        ? formatMcpTable(topics, [
            { header: "ID", value: (t) => t.id },
            {
              header: "Topic",
              value: (t) => t.name,
              format: truncatedCell(60),
            },
            { header: "Recommendation", value: (t) => t.recommendation },
            { header: "Score", value: (t) => t.score },
            { header: "Main keyword", value: (t) => t.mainKeyword },
            { header: "Keywords", value: (t) => t.keywordCount },
            { header: "Volume", value: (t) => t.volume },
            { header: "Difficulty", value: (t) => t.difficulty },
            { header: "Clicks", value: (t) => t.searchClicks },
            { header: "Position", value: (t) => t.position },
          ])
        : "No topics match. Build them with build_content_topics.";
    const buildText = result.build
      ? `Latest build ${result.build.status} (${result.build.groupingMode} grouping)${result.build.partialReason ? `, partial: ${result.build.partialReason}` : ""}.`
      : "No build yet.";
    return mcpResponse({
      text: `${buildText} Market: location ${result.market.locationCode}, language ${result.market.languageCode}. Search Console period: ${result.searchPeriod.from ? `${result.searchPeriod.from} to ${result.searchPeriod.to}` : "no data"}. Showing ${topics.length} of ${total} topics; ${result.setAside.length} keywords set aside.${result.missing.length > 0 ? ` Missing: ${result.missing.join(", ")}.` : ""}${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${table}`,
      meta,
      structuredContent: {
        topics,
        total,
        nextCursor,
        setAside,
        setAsideTotal: result.setAside.length,
        market: result.market,
        searchPeriod: result.searchPeriod,
        build: result.build,
        missing: result.missing,
      },
    });
  }),
};

// ─── update_content_topic ────────────────────────────────────────────────────

const updateInputSchema = {
  projectId: projectIdSchema,
  action: contentTopicActionSchema,
} as const;

type UpdateArgs = z.infer<z.ZodObject<typeof updateInputSchema>>;

export const updateContentTopicTool = {
  name: "update_content_topic",
  config: {
    title: "Update content topic",
    description:
      "Change content topics by hand; the change survives later builds. Actions: pin or unpin (keep a topic through rebuilds), reject or restore (hide a topic or bring it back), rename, merge (topicId into intoTopicId), split (move keywordIds into a new named topic) and moveKeywords (move keywordIds to topicId, or set them aside with topicId null). Keyword ids come from get_content_topics with topicId, or from its setAside list. If both topics in a merge are linked to an action, pass keepActionId, the actionId shown in the rows, to say which action stays. Merge is final and cannot be undone. To recover merged keywords, use split or moveKeywords with the ids of the keywords set aside. Returns every topic the change touched; a topic emptied by a split or move comes back with keywordCount 0. Uses no credits.",
    inputSchema: updateInputSchema,
    outputSchema: z.looseObject({
      topics: z.array(topicRowSchema),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: UpdateArgs, context) => {
    const { topics } = await ContentTopicService.updateTopic(args);
    const meta = buildProjectMeta(
      context,
      args.projectId,
      contentPath(args.projectId),
      topicsTab,
    );
    const emptied = topics.filter((t) => t.keywordCount === 0).length;
    const table = formatMcpTable(topics, [
      { header: "ID", value: (t) => t.id },
      { header: "Topic", value: (t) => t.name, format: truncatedCell(60) },
      { header: "Recommendation", value: (t) => t.recommendation },
      { header: "Score", value: (t) => t.score },
      { header: "Keywords", value: (t) => t.keywordCount },
    ]);
    return mcpResponse({
      text: `Updated ${topics.length} topics.${emptied > 0 ? ` ${emptied} now have 0 keywords because the change moved them out.` : ""}\n\n${table}`,
      meta,
      structuredContent: { topics },
    });
  }),
};
