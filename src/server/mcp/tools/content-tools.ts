import { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { errorCodeSchema } from "@/shared/error-codes";
import { ContentService } from "@/server/features/content/services/ContentService";
import { TopicTitleService } from "@/server/features/content-plan/services/topicTitles";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  CONTENT_GENERATION_STATUSES,
  CONTENT_SCORES,
  CONTENT_ITEM_STATUSES,
  CONTENT_RECOMMENDATION_TYPES,
  contentItemRefSchema,
  contentOverviewSchema,
  contentRecommendationsSchema,
  createContentItemSchema,
  saveContentStepSchema,
} from "@/types/schemas/content";
import { createArticleFromTitleSchema } from "@/types/schemas/contentPlan";

export const contentPath = (projectId: string) => `/p/${projectId}/content`;

// ─── get_content_recommendations ─────────────────────────────────────────────

const recommendationsInputSchema = {
  projectId: projectIdSchema,
  type: contentRecommendationsSchema.shape.type.describe(
    "Only this kind: write, publish, index, optimize or sponsor. Omit for all.",
  ),
} as const;

type RecommendationsArgs = z.infer<
  z.ZodObject<typeof recommendationsInputSchema>
>;

export const getContentRecommendationsTool = {
  name: "get_content_recommendations",
  config: {
    title: "Get content recommendations",
    description:
      "List the open content recommendations for a project: prompts worth writing an article for, articles to publish or get indexed, pages to optimize and sponsor opportunities, with counts per kind. Use the ID (promptId) from a write recommendation with generate_article.",
    inputSchema: recommendationsInputSchema,
    outputSchema: z.looseObject({
      recommendations: z.array(
        z.looseObject({
          id: z.string(),
          type: z.enum(CONTENT_RECOMMENDATION_TYPES),
          reasonKey: z.string(),
          promptId: z.string().nullable(),
          prompt: z.string().nullable(),
          contentItemId: z.string().nullable(),
          url: z.string().nullable(),
          priority: z.number(),
        }),
      ),
      counts: z.looseObject({}),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: RecommendationsArgs, context) => {
    const result = await ContentService.listRecommendations({
      projectId: args.projectId,
      type: args.type,
    });
    const text =
      result.recommendations.length > 0
        ? formatMcpTable(result.recommendations, [
            { header: "ID", value: (r) => r.promptId ?? r.contentItemId },
            { header: "Type", value: (r) => r.type },
            {
              header: "Prompt or item",
              value: (r) => r.prompt ?? r.itemTitle ?? r.contentItemId,
              format: truncatedCell(60),
            },
            { header: "Why", value: (r) => r.reasonKey },
            { header: "URL", value: (r) => r.url },
          ])
        : "No open content recommendations.";
    return mcpResponse({
      text,
      meta: buildProjectMeta(
        context,
        args.projectId,
        contentPath(args.projectId),
      ),
      structuredContent: {
        recommendations: result.recommendations,
        counts: result.counts,
      },
    });
  }),
};

// ─── generate_article ────────────────────────────────────────────────────────

const generateInputSchema = {
  projectId: projectIdSchema,
  promptId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Tracked prompt id (from get_content_recommendations) to write for. Pass exactly one of promptId, title or actionId.",
    ),
  title: createContentItemSchema.shape.title.describe(
    "Working title for an article without a tracked prompt. Pass exactly one of promptId, title or actionId.",
  ),
  actionId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Id of a content action (get_action nextStep names this tool): writes the article the action owns, with its topic brief. Pass exactly one of promptId, title or actionId.",
    ),
  topicId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Content plan topic id (from suggest_article_titles or get_content_topics). With title and keyword, writes that title linked to the topic with its brief and the keyword as focus keyphrase.",
    ),
  keyword: createArticleFromTitleSchema.shape.keyword
    .optional()
    .describe(
      "The title's keyword from suggest_article_titles; becomes the focus keyphrase. Only with topicId and title.",
    ),
  documentIds: saveContentStepSchema.shape.documentIds.describe(
    "Knowledge document ids (from list_knowledge) to ground the article in.",
  ),
  style: saveContentStepSchema.shape.style.describe(
    "Writing style. Defaults to the standard style.",
  ),
} as const;

type GenerateArgs = z.infer<z.ZodObject<typeof generateInputSchema>>;

export const generateArticleTool = {
  name: "generate_article",
  config: {
    title: "Generate article",
    description:
      "Write an article for a tracked prompt, a title (optionally a suggest_article_titles title with its topicId and keyword, which links it to the topic and sets its focus keyphrase) or a content action, grounded in the project's knowledge documents. Pass exactly one of promptId, title or actionId. Paid: it spends LLM credits and, on hosted, one unit of the monthly article allowance; it needs an OpenRouter API key. Generation runs in the background: poll get_content_item until generationStatus is null (done) or failed. Paragraphs the sources do not support are wrapped in <mark data-unverified> so you can review or rewrite them. Returns estimatedCredits (null when self-hosted). A refused request (no key, credits or allowance, or an unknown document) creates nothing, except with actionId: a call refused after the start (such as an unknown document) can leave the action's empty article, so call again with the same actionId. The same call retries a failed generation. An article that already has text is never overwritten.",
    inputSchema: generateInputSchema,
    outputSchema: z.looseObject({
      itemId: z.string(),
      status: z.enum(CONTENT_ITEM_STATUSES),
      generationStatus: z.literal("queued"),
      proposedPrompt: z.string().nullable(),
      estimatedCredits: z.number().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: GenerateArgs, context) => {
    const {
      projectId,
      promptId,
      title,
      actionId,
      topicId,
      keyword,
      documentIds,
      style,
    } = args;
    if ([promptId, title, actionId].filter(Boolean).length !== 1) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of promptId, title or actionId.",
      );
    }
    if ((topicId || keyword) && !(topicId && keyword && title)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Pass topicId and keyword together, with the title from suggest_article_titles.",
      );
    }
    const customer = { ...context.billing, projectId };
    let result;
    if (actionId) {
      result = {
        ...(await GrowthActionService.generateActionContent({
          customer,
          actionId,
          type: "content",
          actor: mcpActor(context.auth),
          documentIds,
          style,
        })),
        proposedPrompt: null,
      };
    } else if (topicId && keyword && title) {
      result = {
        ...(await TopicTitleService.generateArticleFromTitle({
          customer,
          topicId,
          title,
          keyword,
          documentIds,
          style,
        })),
        proposedPrompt: null,
      };
    } else {
      result = await ContentService.createAndGenerate({
        customer,
        promptId,
        title,
        documentIds,
        style,
      });
    }
    const { itemId, estimatedCredits, proposedPrompt } = result;
    return mcpResponse({
      text: `Queued article ${itemId}${estimatedCredits !== null ? ` (needs about ${estimatedCredits} credits)` : ""}. Poll get_content_item until generationStatus is null or failed.`,
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: {
        itemId,
        status: "brief" as const,
        generationStatus: "queued" as const,
        proposedPrompt: proposedPrompt ?? null,
        estimatedCredits,
      },
    });
  }),
};

// ─── get_content_item ────────────────────────────────────────────────────────

const itemInputSchema = {
  projectId: projectIdSchema,
  itemId: contentItemRefSchema.shape.itemId.describe(
    "Content item id returned by generate_article.",
  ),
} as const;

export const contentSeoOutputSchema = z.looseObject({
  focusKeyphrase: z.string().nullable(),
  synonyms: z.array(z.string()),
  seoTitle: z.string().nullable(),
  metaDescription: z.string().nullable(),
  slug: z.string().nullable(),
  cornerstone: z.boolean(),
  noindex: z.boolean(),
  canonicalUrl: z.string().nullable(),
  seoScore: z.enum(CONTENT_SCORES).nullable(),
  readabilityScore: z.enum(CONTENT_SCORES).nullable(),
});

type ItemArgs = z.infer<z.ZodObject<typeof itemInputSchema>>;

export const getContentItemTool = {
  name: "get_content_item",
  config: {
    title: "Get content item",
    description:
      "Read a content item: status, generation progress, citation count, the latest article body in Markdown and the sources it used. Also returns the SEO fields (focus keyphrase, synonyms, SEO title, meta description, slug, cornerstone, and the noindex and canonical URL to apply when publishing) and the stored SEO and readability scores (green, orange or red; null until the article has text); use check_article for the rule-by-rule check and update_content_item to change the fields. generationStatus is null once generation has finished; failed means it did not complete, and generationError then holds the reason code. Unverified paragraphs are wrapped in <mark data-unverified>.",
    inputSchema: itemInputSchema,
    outputSchema: z.looseObject({
      id: z.string(),
      title: z.string(),
      status: z.enum(CONTENT_ITEM_STATUSES),
      generationStatus: z.enum(CONTENT_GENERATION_STATUSES).nullable(),
      generationError: errorCodeSchema.nullable(),
      citations: z.number(),
      latest: z
        .looseObject({ kind: z.string(), bodyMarkdown: z.string() })
        .nullable(),
      sources: z.array(z.looseObject({ title: z.string() })),
      seo: contentSeoOutputSchema,
      ...optionalMetaOutputSchema,
    }),
    // Not read-only: loading the item reconciles a dead background generation
    // to failed (like get_audit_status).
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: ItemArgs, context) => {
    const item = await ContentService.getItem({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
      itemId: args.itemId,
    });
    const header = `${item.title} (${item.status}, generation: ${item.generationStatus ?? "done"}${item.generationError ? ` (${item.generationError})` : ""}, ${item.citations} citations, ${item.seo.focusKeyphrase ? `keyphrase: "${item.seo.focusKeyphrase}"` : "no keyphrase"}, SEO ${item.seo.seoScore ?? "not scored"}, readability ${item.seo.readabilityScore ?? "not scored"})`;
    return mcpResponse({
      text: item.latest ? `${header}\n\n${item.latest.bodyMarkdown}` : header,
      meta: buildProjectMeta(
        context,
        args.projectId,
        contentPath(args.projectId),
      ),
      structuredContent: item,
    });
  }),
};

// ─── list_content_items ──────────────────────────────────────────────────────

const listInputSchema = {
  projectId: projectIdSchema,
  status: contentOverviewSchema.shape.libraryStatus.describe(
    "Only items in this status. Omit for all.",
  ),
  q: contentOverviewSchema.shape.q.describe("Case-insensitive title search."),
} as const;

type ListArgs = z.infer<z.ZodObject<typeof listInputSchema>>;

export const listContentItemsTool = {
  name: "list_content_items",
  config: {
    title: "List content items",
    description:
      "List a project's content items (articles), newest first: id, title, status, generation status, publication URL, index state and citation count. Use an id with get_content_item, update_content_item or request_content_indexing. Uses no credits.",
    inputSchema: listInputSchema,
    outputSchema: z.looseObject({
      items: z.array(
        z.looseObject({
          id: z.string(),
          title: z.string(),
          status: z.enum(CONTENT_ITEM_STATUSES),
          generationStatus: z.enum(CONTENT_GENERATION_STATUSES).nullable(),
          publicationUrl: z.string().nullable(),
        }),
      ),
      ...optionalMetaOutputSchema,
    }),
    // Not read-only: listing reconciles a dead background generation to
    // failed (like get_content_item).
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: ListArgs, context) => {
    const rows = await ContentService.listLibrary({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
      status: args.status,
      q: args.q,
    });
    const items = rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      generationStatus: r.generationStatus,
      publicationUrl: r.publicationUrl,
      indexState: r.indexState,
      citations: r.citations,
      updatedAt: r.updatedAt,
    }));
    const text =
      items.length > 0
        ? formatMcpTable(items, [
            { header: "ID", value: (r) => r.id },
            {
              header: "Title",
              value: (r) => r.title,
              format: truncatedCell(60),
            },
            { header: "Status", value: (r) => r.status },
            { header: "Generation", value: (r) => r.generationStatus },
            { header: "URL", value: (r) => r.publicationUrl },
          ])
        : "No content items yet.";
    return mcpResponse({
      text,
      meta: buildProjectMeta(
        context,
        args.projectId,
        contentPath(args.projectId),
      ),
      structuredContent: { items },
    });
  }),
};
