import { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { ContentService } from "@/server/features/content/services/ContentService";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  contentPath,
  contentSeoOutputSchema,
  generateArticleTool,
} from "@/server/mcp/tools/content-tools";
import {
  CONTENT_ITEM_STATUSES,
  contentItemRefSchema,
  createContentItemSchema,
  requestIndexingSchema,
  saveContentSeoSchema,
  saveContentVersionSchema,
  updateContentStatusSchema,
} from "@/types/schemas/content";

// ─── optimize_content ────────────────────────────────────────────────────────

const optimizeInputSchema = {
  projectId: projectIdSchema,
  sourceUrl: createContentItemSchema.shape.sourceUrl.describe(
    "Public page URL to optimize. Pass exactly one of sourceUrl or sourceText, or revisesItemId alone.",
  ),
  sourceText: createContentItemSchema.shape.sourceText.describe(
    "Article text to optimize, instead of a URL.",
  ),
  revisesItemId: createContentItemSchema.shape.revisesItemId.describe(
    "Optional published content item this revises; its URL is used when no source is given.",
  ),
  title: createContentItemSchema.shape.title.describe(
    "Optional working title for the optimized article.",
  ),
  actionId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Id of an optimize action (get_action nextStep names this tool): revises the page the action owns. Pass it alone, without sourceUrl, sourceText, revisesItemId or title.",
    ),
  documentIds: generateArticleTool.config.inputSchema.documentIds,
  style: generateArticleTool.config.inputSchema.style,
} as const;

type OptimizeArgs = z.infer<z.ZodObject<typeof optimizeInputSchema>>;

export const optimizeContentTool = {
  name: "optimize_content",
  config: {
    title: "Optimize content",
    description:
      "Revise an existing page or article to be more likely to be cited by AI engines: only the parts the failing readiness checks need change, and the rest of the text is kept, from a public URL, pasted text, a published content item or an optimize action (actionId). The URL is fetched safely. Paid: it spends LLM credits and, on hosted, one unit of the monthly article allowance; it needs an OpenRouter API key. Generation runs in the background: poll get_content_item until generationStatus is null (done) or failed. Returns estimatedCredits (null when self-hosted). A refused request (no key, credits or allowance, an unreadable URL or an unknown document) creates nothing, except with actionId: a call refused after the start (such as an unknown document) can leave the action's empty article, so call again with the same actionId. The same call retries a failed generation. An article that already has text is never overwritten.",
    inputSchema: optimizeInputSchema,
    outputSchema: generateArticleTool.config.outputSchema,
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: OptimizeArgs, context) => {
    const { projectId, actionId, ...source } = args;
    const customer = { ...context.billing, projectId };
    let result;
    if (actionId) {
      if (
        source.sourceUrl ||
        source.sourceText ||
        source.revisesItemId ||
        source.title
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "actionId cannot be combined with sourceUrl, sourceText, revisesItemId or title.",
        );
      }
      result = {
        ...(await GrowthActionService.generateActionContent({
          customer,
          actionId,
          type: "optimize",
          actor: mcpActor(context.auth),
          documentIds: source.documentIds,
          style: source.style,
        })),
        proposedPrompt: null,
      };
    } else {
      if (!source.sourceUrl && !source.sourceText && !source.revisesItemId) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Pass sourceUrl, sourceText, revisesItemId or actionId.",
        );
      }
      result = await ContentService.createAndGenerate({ customer, ...source });
    }
    const { itemId, proposedPrompt, estimatedCredits } = result;
    return mcpResponse({
      text: `Queued optimization ${itemId}${estimatedCredits !== null ? ` (needs about ${estimatedCredits} credits)` : ""}. Poll get_content_item until generationStatus is null or failed.`,
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: {
        itemId,
        status: "draft" as const,
        generationStatus: "queued" as const,
        proposedPrompt: proposedPrompt ?? null,
        estimatedCredits,
      },
    });
  }),
};

// ─── update_content_item ─────────────────────────────────────────────────────

const updateInputSchema = {
  projectId: projectIdSchema,
  itemId: contentItemRefSchema.shape.itemId.describe("Content item id."),
  bodyMarkdown: saveContentVersionSchema.shape.bodyMarkdown
    .optional()
    .describe(
      "New article body in Markdown; saved as a new edited version. Pass at most one of bodyMarkdown or status; SEO fields can go alone or with either.",
    ),
  status: updateContentStatusSchema.shape.status
    .optional()
    .describe(
      "New status: draft, ready or published. Pass at most one of bodyMarkdown or status; SEO fields can go alone or with either.",
    ),
  publicationUrl: updateContentStatusSchema.shape.publicationUrl.describe(
    "Public URL of the article. Required when status is published.",
  ),
  focusKeyphrase: z
    .string()
    .max(1000)
    .optional()
    .describe(
      "Focus keyphrase, up to 100 characters (saved lower-case). An empty string clears it; omit to keep it.",
    ),
  synonyms: z
    .array(z.string().max(1000))
    .max(5)
    .optional()
    .describe(
      "Up to 5 keyphrase synonyms of up to 100 characters each. An empty array clears them; omit to keep them.",
    ),
  seoTitle: z
    .string()
    .max(1000)
    .optional()
    .describe(
      "SEO title, up to 200 characters. An empty string clears it; omit to keep it.",
    ),
  metaDescription: z
    .string()
    .max(2000)
    .optional()
    .describe(
      "Meta description, up to 320 characters. An empty string clears it; omit to keep it.",
    ),
  slug: z
    .string()
    .max(1000)
    .optional()
    .describe(
      "URL slug, up to 100 characters of letters, digits and single hyphens. An empty string clears it; omit to keep it.",
    ),
  cornerstone: z
    .boolean()
    .optional()
    .describe(
      "Marks the article as cornerstone content, one of the site's most important pages; the check then asks for at least 900 words and an outbound link. Omit to keep it.",
    ),
  noindex: z
    .boolean()
    .optional()
    .describe(
      "True asks search engines not to index the published page (apply it as robots noindex when publishing). Omit to keep it.",
    ),
  canonicalUrl: z
    .string()
    .max(2048)
    .optional()
    .describe(
      "Canonical URL (http or https) when another page is the original. An empty string clears it; omit to keep it.",
    ),
} as const;

type UpdateArgs = z.infer<z.ZodObject<typeof updateInputSchema>>;

export const updateContentItemTool = {
  name: "update_content_item",
  config: {
    title: "Update content item",
    description:
      "Edit a content item: save a new article body (kept as a new version), change its status to draft, ready or published, and/or set its SEO fields (focusKeyphrase, synonyms, seoTitle, metaDescription, slug, cornerstone, noindex, canonicalUrl). Pass at most one of bodyMarkdown or status; SEO fields can go alone or with either. Publishing needs publicationUrl. Saving rescores the article. Returns the compact item with its seo block (fields and SEO and readability scores), not the body. Use check_article for the rule-by-rule check.",
    inputSchema: updateInputSchema,
    outputSchema: z.looseObject({
      id: z.string(),
      status: z.enum(CONTENT_ITEM_STATUSES),
      publicationUrl: z.string().nullable(),
      latestVersionId: z.string().nullable(),
      seo: contentSeoOutputSchema,
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: UpdateArgs, context) => {
    const {
      projectId,
      itemId,
      bodyMarkdown,
      status,
      publicationUrl,
      ...seoArgs
    } = args;
    const hasSeo = Object.values(seoArgs).some((v) => v !== undefined);
    if (bodyMarkdown && status) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Pass bodyMarkdown or status, not both.",
      );
    }
    if (!bodyMarkdown && !status && !hasSeo) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Pass bodyMarkdown, status or SEO fields.",
      );
    }
    // Checked before the SEO save so a refused publish leaves nothing half written.
    if (status === "published" && !publicationUrl) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Add the URL where the article is published.",
      );
    }
    const seo = hasSeo
      ? saveContentSeoSchema.parse({ projectId, itemId, ...seoArgs })
      : null;
    const customer = { ...context.billing, projectId };
    if (seo) await ContentService.saveSeo({ customer, ...seo });
    const item = status
      ? await ContentService.updateStatus({
          customer,
          itemId,
          status,
          publicationUrl,
        })
      : bodyMarkdown
        ? await ContentService.saveVersion({ customer, itemId, bodyMarkdown })
        : await ContentService.getItem({
            projectId,
            organizationId: context.auth.organizationId,
            itemId,
          });
    const result = {
      id: item.id,
      status: item.status,
      publicationUrl: item.publicationUrl,
      latestVersionId: item.latest?.id ?? null,
      seo: item.seo,
    };
    return mcpResponse({
      text: `Updated ${item.title} (${item.status}). SEO ${item.seo.seoScore ?? "not scored"}, readability ${item.seo.readabilityScore ?? "not scored"}.`,
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: result,
    });
  }),
};

// ─── request_content_indexing ────────────────────────────────────────────────

const indexingInputSchema = {
  projectId: projectIdSchema,
  itemIds: requestIndexingSchema.shape.itemIds.describe(
    "Content item ids to get indexed (up to 25).",
  ),
} as const;

type IndexingArgs = z.infer<z.ZodObject<typeof indexingInputSchema>>;

export const requestContentIndexingTool = {
  name: "request_content_indexing",
  config: {
    title: "Request content indexing",
    description:
      "Ask search engines to index published articles. Only published or tracked items with a publication URL are submitted; the rest are listed in skipped. Pings IndexNow and checks Search Console when it is connected. Free.",
    inputSchema: indexingInputSchema,
    outputSchema: z.looseObject({
      submitted: z.number(),
      skipped: z.array(z.string()),
      errors: z.array(z.string()),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: IndexingArgs, context) => {
    const { projectId, itemIds } = args;
    const customer = { ...context.billing, projectId };
    const result = await ContentService.requestIndexing({ customer, itemIds });
    return mcpResponse({
      text: `Submitted ${result.submitted} item(s) for indexing; ${result.skipped.length} skipped, ${result.errors.length} errors.`,
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: result,
    });
  }),
};

// ─── accept_proposed_prompt ──────────────────────────────────────────────────

const acceptPromptInputSchema = {
  projectId: projectIdSchema,
  itemId: contentItemRefSchema.shape.itemId.describe(
    "Content item id of a titled article with a proposedPrompt.",
  ),
} as const;

type AcceptPromptArgs = z.infer<z.ZodObject<typeof acceptPromptInputSchema>>;

export const acceptProposedPromptTool = {
  name: "accept_proposed_prompt",
  config: {
    title: "Accept proposed prompt",
    description:
      "Add an article's proposed prompt (proposedPrompt from get_content_item) to AI visibility tracking and link the article to it. Creates a tracker, with weekly paid checks, if the project has none.",
    inputSchema: acceptPromptInputSchema,
    outputSchema: z.looseObject({
      id: z.string(),
      promptId: z.string().nullable(),
      prompt: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: AcceptPromptArgs, context) => {
    const { projectId, itemId } = args;
    const customer = { ...context.billing, projectId };
    const item = await ContentService.saveStep({
      customer,
      itemId,
      step: "prompt",
    });
    return mcpResponse({
      text: `Now tracking "${item.prompt}" for ${item.title}.`,
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: {
        id: item.id,
        promptId: item.promptId,
        prompt: item.prompt,
      },
    });
  }),
};
