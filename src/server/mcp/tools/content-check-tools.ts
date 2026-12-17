import { z } from "zod";
import {
  checkItemLatest,
  checkProjectText,
} from "@/server/features/content/services/contentScores";
import { AppError } from "@/server/lib/errors";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { contentPath } from "@/server/mcp/tools/content-tools";
import { articleCheckSchema } from "@/types/schemas/articleCheck";
import {
  contentItemRefSchema,
  saveContentVersionSchema,
} from "@/types/schemas/content";

const inputSchema = {
  projectId: projectIdSchema,
  itemId: contentItemRefSchema.shape.itemId
    .optional()
    .describe("Content item to check (itemId mode). Pass this or text."),
  text: saveContentVersionSchema.shape.bodyMarkdown
    .optional()
    .describe("Article Markdown to check (text mode). Pass this or itemId."),
  keyphrase: z
    .string()
    .max(100)
    .optional()
    .describe("Focus keyphrase. Text mode only."),
  synonyms: z
    .array(z.string().max(100))
    .max(5)
    .optional()
    .describe("Keyphrase synonyms. Text mode only."),
  title: z
    .string()
    .max(200)
    .optional()
    .describe("SEO title to check. Text mode only."),
  metaDescription: z
    .string()
    .max(320)
    .optional()
    .describe("Meta description to check. Text mode only."),
  slug: z.string().max(100).optional().describe("URL slug. Text mode only."),
  cornerstone: z
    .boolean()
    .optional()
    .describe(
      "Check as cornerstone content (stricter text length and outbound link rules). Text mode only.",
    ),
  language: z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional()
    .describe(
      "ISO 639-1 language code, such as en. Text mode only. Defaults to the project's language.",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

export const checkArticleTool = {
  name: "check_article",
  config: {
    title: "Check article",
    description:
      "SEO and readability check of an article with OpenSEO's checker: every rule with its color (green, orange, red, na) and a hint, plus the two scores and stats. Pass itemId to check a content item's latest body with its stored focus keyphrase, synonyms, SEO title, meta description and slug, or text (Markdown) with optional keyphrase, synonyms, title, metaDescription, slug and language. Without language, the project's language is used. Free and saves nothing: stored scores change only when the item is saved (update_content_item). Use it to revise an article until the rules are green.",
    inputSchema,
    outputSchema: articleCheckSchema.extend({ ...optionalMetaOutputSchema }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const { projectId, itemId, text, ...rest } = args;
    if (!itemId === !text) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Pass exactly one of itemId or text.",
      );
    }
    if (itemId && Object.values(rest).some((value) => value !== undefined)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "keyphrase, synonyms, title, metaDescription, slug, cornerstone and language apply only with text; use update_content_item to change an item's SEO fields.",
      );
    }
    const check = itemId
      ? await checkItemLatest(projectId, itemId)
      : await checkProjectText(projectId, { markdown: text ?? "", ...rest });

    const flagged = [...check.seo.rules, ...check.readability.rules].filter(
      (rule) => rule.color === "red" || rule.color === "orange",
    );
    const { words, keyphraseCount, density } = check.stats;
    const lines = [
      `SEO: ${check.seo.score}. Readability: ${check.readability.score}. ${words} words, keyphrase ${keyphraseCount} times (${density.toFixed(1)}%).`,
      ...(flagged.length > 0
        ? flagged.map((rule) => `- [${rule.color}] ${rule.id}: ${rule.hint}`)
        : ["All rules pass."]),
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(context, projectId, contentPath(projectId)),
      structuredContent: { ...check },
    });
  }),
};
