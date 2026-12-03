import { z } from "zod";
import { ContentPlanService } from "@/server/features/content-plan/services/ContentPlanService";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  formatMcpTable,
  sectionTableBudget,
  truncatedCell,
  type McpTableColumn,
} from "@/server/mcp/table";
import {
  contentPlanActionSchema,
  contentPlanListSchema,
  contentTopicActionSchema,
  contentTopicListSchema,
  type ContentPlanItem,
  type ContentTopicRow,
  type TopicKeywordRow,
} from "@/types/schemas/contentPlan";

const contentMeta = (
  context: Parameters<typeof buildProjectMeta>[0],
  projectId: string,
  tab: "topics" | "plan",
) => buildProjectMeta(context, projectId, `/p/${projectId}/content`, { tab });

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
    const meta = contentMeta(context, args.projectId, "topics");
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

const readAnnotations = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
};

const topicRowSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  recommendation: z.string(),
  score: z.number(),
});

const setAsideSchema = z.looseObject({ id: z.string(), keyword: z.string() });

const topicSummaryColumns: McpTableColumn<ContentTopicRow>[] = [
  { header: "ID", value: (t) => t.id },
  { header: "Topic", value: (t) => t.name, format: truncatedCell(60) },
  { header: "Recommendation", value: (t) => t.recommendation },
  { header: "Score", value: (t) => t.score },
  { header: "Keywords", value: (t) => t.keywordCount },
];

const topicColumns: McpTableColumn<ContentTopicRow>[] = [
  ...topicSummaryColumns,
  { header: "Main keyword", value: (t) => t.mainKeyword },
  { header: "Volume", value: (t) => t.volume },
  { header: "Difficulty", value: (t) => t.difficulty },
  { header: "Clicks", value: (t) => t.searchClicks },
  { header: "Position", value: (t) => t.position },
];

const setAsideColumns: McpTableColumn<TopicKeywordRow>[] = [
  { header: "ID", value: (k) => k.id },
  { header: "Keyword", value: (k) => k.keyword, format: truncatedCell(60) },
  { header: "Reason", value: (k) => k.setAsideReason },
  { header: "Volume", value: (k) => k.volume },
  { header: "Difficulty", value: (k) => k.difficulty },
  { header: "Intent", value: (k) => k.intent },
];

export const getContentTopicsTool = {
  name: "get_content_topics",
  config: {
    title: "Get content topics",
    description:
      "Read the project's content topics from the latest build: each with recommendation (new_page, optimize or skip), score, main keyword, search volume, difficulty and Search Console clicks; plus keywords set aside (brands, off-offer), the latest build's status and cost, and what data is missing. Pass topicId for one topic in full, with its keywords, pages, cannibalization, related prompts and a writing brief. limit and cursor page the topics and the set-aside keywords together, so follow nextCursor to read all of both; the filters do not apply to setAside. A null value means no data, not zero. Build topics first with build_content_topics. Uses no credits.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      topics: z.array(topicRowSchema).optional(),
      total: z.number().optional(),
      nextCursor: z.string().nullable().optional(),
      setAside: z.array(setAsideSchema).optional(),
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
    annotations: readAnnotations,
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const { projectId, topicId, limit, cursor, ...filters } = args;
    const meta = contentMeta(context, projectId, "topics");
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
    const end = offset + limit;
    const topics = result.topics.slice(offset, end);
    const setAside = result.setAside.slice(offset, end);
    const setAsideTotal = result.setAside.length;
    const nextCursor =
      end < Math.max(total, setAsideTotal) ? String(end) : null;
    const budget = sectionTableBudget(setAside.length > 0 ? 2 : 1);
    const table =
      topics.length > 0
        ? formatMcpTable(topics, topicColumns, budget)
        : total > 0
          ? "No more topics on this page."
          : "No topics match. Build them with build_content_topics.";
    const setAsideTable =
      setAside.length > 0
        ? `\n\nKeywords set aside:\n${formatMcpTable(setAside, setAsideColumns, budget)}`
        : "";
    const buildText = result.build
      ? `Latest build ${result.build.status} (${result.build.groupingMode} grouping)${result.build.partialReason ? `, partial: ${result.build.partialReason}` : ""}.`
      : "No build yet.";
    return mcpResponse({
      text: `${buildText} Market: location ${result.market.locationCode}, language ${result.market.languageCode}. Search Console period: ${result.searchPeriod.from ? `${result.searchPeriod.from} to ${result.searchPeriod.to}` : "no data"}. Showing ${topics.length} of ${total} topics. Showing ${setAside.length} of ${setAsideTotal} keywords set aside.${result.missing.length > 0 ? ` Missing: ${result.missing.join(", ")}.` : ""}${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${table}${setAsideTable}`,
      meta,
      structuredContent: {
        topics,
        total,
        nextCursor,
        setAside,
        setAsideTotal,
        market: result.market,
        searchPeriod: result.searchPeriod,
        build: result.build,
        missing: result.missing,
      },
    });
  }),
};

// ─── get_content_plan ────────────────────────────────────────────────────────

const planInputSchema = {
  projectId: projectIdSchema,
  ...contentPlanListSchema.shape,
  limit: getInputSchema.limit,
  cursor: getInputSchema.cursor,
} as const;

type PlanArgs = z.infer<z.ZodObject<typeof planInputSchema>>;

const planItemSchema = z.looseObject({
  id: z.string(),
  topicId: z.string(),
  topic: z.string(),
  dueDate: z.string(),
  status: z.string(),
  actionId: z.string().nullable(),
});

const planTable = (items: ContentPlanItem[]) =>
  formatMcpTable(items, [
    { header: "Topic ID", value: (i) => i.topicId },
    { header: "Topic", value: (i) => i.topic, format: truncatedCell(60) },
    { header: "Due", value: (i) => i.dueDate },
    { header: "Placed by", value: (i) => i.placedBy },
    { header: "Status", value: (i) => i.status },
    { header: "Recommendation", value: (i) => i.recommendation },
    { header: "Score", value: (i) => i.score },
    { header: "Author", value: (i) => i.authorUserId },
    { header: "Action ID", value: (i) => i.actionId },
    { header: "Content item ID", value: (i) => i.contentItemId },
    { header: "Published", value: (i) => i.publicationUrl ?? i.publishedAt },
  ]);

export const getContentPlanTool = {
  name: "get_content_plan",
  config: {
    title: "Get content plan",
    description:
      "Read the project's content plan: the accepted content topics by due date, each with status (planned, writing, ready, published or dropped), author, score, its linked action, and the article and publication URL once they exist; plus the capacity in articles per month. placedBy is rule for a date the calendar chose and user for one set by hand. Filter by due date with from and to (YYYY-MM-DD, both inclusive) and by topic name with q. A null value means no data. Accept, move or un-accept topics with update_content_topic. Uses no credits.",
    inputSchema: planInputSchema,
    outputSchema: z.looseObject({
      capacity: z.number(),
      items: z.array(planItemSchema),
      total: z.number(),
      nextCursor: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: readAnnotations,
  },
  handler: withMcpProjectAuth(async (args: PlanArgs, context) => {
    const { projectId, limit, cursor, ...filters } = args;
    const plan = await ContentPlanService.getPlan({ projectId, ...filters });
    const offset = Number(cursor ?? 0);
    const total = plan.items.length;
    const items = plan.items.slice(offset, offset + limit);
    const nextCursor = offset + limit < total ? String(offset + limit) : null;
    return mcpResponse({
      text: `Capacity: ${plan.capacity} articles per month. Showing ${items.length} of ${total} plan items.${nextCursor ? ` Next cursor ${nextCursor}.` : ""}\n\n${items.length > 0 ? planTable(items) : "No plan items match. Accept topics with update_content_topic."}`,
      meta: contentMeta(context, projectId, "plan"),
      structuredContent: {
        capacity: plan.capacity,
        items,
        total,
        nextCursor,
      },
    });
  }),
};

// ─── update_content_topic ────────────────────────────────────────────────────

const updateInputSchema = {
  projectId: projectIdSchema,
  action: z.discriminatedUnion("type", [
    ...contentTopicActionSchema.options,
    ...contentPlanActionSchema.options,
  ]),
} as const;

type UpdateArgs = z.infer<z.ZodObject<typeof updateInputSchema>>;

export const updateContentTopicTool = {
  name: "update_content_topic",
  config: {
    title: "Update content topic",
    description:
      "Change content topics and the content plan by hand; the change survives later builds. Topic actions: pin or unpin (keep a topic through rebuilds), reject or restore (hide a topic or bring it back), rename, merge (topicId into intoTopicId), split (move keywordIds into a new named topic) and moveKeywords (move keywordIds to topicId, or set them aside with topicId null). Keyword ids come from get_content_topics with topicId, or from its setAside list. If both topics in a merge are linked to an action, pass keepActionId, the actionId shown in the rows, to say which action stays. Merge is final and cannot be undone. To recover merged keywords, use split or moveKeywords with the ids of the keywords set aside. Returns every topic the change touched; a topic emptied by a split or moveKeywords comes back with keywordCount 0. Plan actions: accept (add topicIds to the plan; each gets exactly one action: a new open one, or the existing one, linked with its status kept, except that proposed becomes open), move (set the dueDate of an accepted topic, YYYY-MM-DD, which the calendar then keeps; optionally its authorUserId, a workspace member, or null to clear it), capacity (articles perMonth; recalculates the dates of planned items not set by hand) and unaccept (take topicId out of the plan; its due date and author are dropped, the action and a started article stay, and accepting again links the same action). Read the plan with get_content_plan. Uses no credits.",
    inputSchema: updateInputSchema,
    outputSchema: z.looseObject({
      topics: z.array(topicRowSchema).optional(),
      accepted: z.number().optional(),
      linked: z.number().optional(),
      item: planItemSchema.optional(),
      capacity: z.number().optional(),
      topicId: z.string().optional(),
      actionId: z.string().nullable().optional(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: UpdateArgs, context) => {
    const { projectId, action } = args;
    const planMeta = contentMeta(context, projectId, "plan");
    switch (action.type) {
      case "accept": {
        const result = await ContentPlanService.accept({
          projectId,
          topicIds: action.topicIds,
          actor: mcpActor(context.auth),
        });
        return mcpResponse({
          text: `Accepted ${result.accepted} topics; ${result.linked} linked to an action that already existed. Read the due dates with get_content_plan.`,
          meta: planMeta,
          structuredContent: result,
        });
      }
      case "move": {
        const item = await ContentPlanService.updateItem({
          projectId,
          organizationId: context.auth.organizationId,
          ref: { topicId: action.topicId },
          dueDate: action.dueDate,
          authorUserId: action.authorUserId,
        });
        return mcpResponse({
          text: `Updated the plan item.\n\n${planTable([item])}`,
          meta: planMeta,
          structuredContent: { item },
        });
      }
      case "capacity": {
        const plan = await ContentPlanService.setCapacity({
          projectId,
          perMonth: action.perMonth,
        });
        return mcpResponse({
          text: `Capacity: ${plan.capacity} articles per month. Read the new due dates with get_content_plan.`,
          meta: planMeta,
          structuredContent: { capacity: plan.capacity },
        });
      }
      case "unaccept": {
        const result = await ContentPlanService.unaccept({
          projectId,
          ref: { topicId: action.topicId },
        });
        return mcpResponse({
          text: `Took topic ${result.topicId} out of the plan.${result.actionId ? ` Its action ${result.actionId} is unchanged.` : ""}`,
          meta: planMeta,
          structuredContent: result,
        });
      }
      default:
    }
    const { topics } = await ContentTopicService.updateTopic({
      projectId,
      action,
    });
    const meta = contentMeta(context, projectId, "topics");
    const emptied = topics.filter((t) => t.keywordCount === 0).length;
    return mcpResponse({
      text: `Updated ${topics.length} topics.${emptied > 0 ? ` ${emptied} now have 0 keywords because the change moved them out.` : ""}\n\n${formatMcpTable(topics, topicSummaryColumns)}`,
      meta,
      structuredContent: { topics },
    });
  }),
};
