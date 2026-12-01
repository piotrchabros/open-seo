import { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { errorCodeSchema } from "@/shared/error-codes";
import { ContentService } from "@/server/features/content/services/ContentService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  CONTENT_GENERATION_STATUSES,
  CONTENT_ITEM_STATUSES,
  CONTENT_RECOMMENDATION_TYPES,
  contentItemRefSchema,
  contentRecommendationsSchema,
  createContentItemSchema,
  saveContentStepSchema,
} from "@/types/schemas/content";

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
      "Tracked prompt id (from get_content_recommendations) to write for. Pass exactly one of promptId or title.",
    ),
  title: createContentItemSchema.shape.title.describe(
    "Working title for an article without a tracked prompt. Pass exactly one of promptId or title.",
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
      "Write an article for a tracked prompt or a title, grounded in the project's knowledge documents. Pass exactly one of promptId or title. Paid: it spends LLM credits and, on hosted, one unit of the monthly article allowance; it needs an OpenRouter API key. Generation runs in the background: poll get_content_item until generationStatus is null (done) or failed. Paragraphs the sources do not support are wrapped in <mark data-unverified> so you can review or rewrite them. Returns estimatedCredits (null when self-hosted). A refused request (no key, credits or allowance, or an unknown document) creates nothing.",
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
    const { projectId, promptId, title, documentIds, style } = args;
    if (!promptId === !title) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of promptId or title.",
      );
    }
    const customer = { ...context.billing, projectId };
    const { itemId, proposedPrompt, estimatedCredits } =
      await ContentService.createAndGenerate({
        customer,
        promptId,
        title,
        documentIds,
        style,
      });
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

type ItemArgs = z.infer<z.ZodObject<typeof itemInputSchema>>;

export const getContentItemTool = {
  name: "get_content_item",
  config: {
    title: "Get content item",
    description:
      "Read a content item: status, generation progress, citation count, the latest article body in Markdown and the sources it used. generationStatus is null once generation has finished; failed means it did not complete, and generationError then holds the reason code. Unverified paragraphs are wrapped in <mark data-unverified>.",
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
    const header = `${item.title} (${item.status}, generation: ${item.generationStatus ?? "done"}${item.generationError ? ` (${item.generationError})` : ""}, ${item.citations} citations)`;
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
