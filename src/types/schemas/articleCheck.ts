import { z } from "zod";
import {
  RULE_COLORS,
  RULE_IDS,
  SCORE_COLORS,
  type ArticleCheck,
} from "@/shared/article-check";

const ruleSchema = z.looseObject({
  id: z.enum(RULE_IDS),
  color: z.enum(RULE_COLORS),
  value: z.union([z.string(), z.number()]).nullable(),
  target: z.string().nullable(),
  locations: z.array(
    z.looseObject({
      paragraph: z.number().int().optional(),
      heading: z.number().int().optional(),
      image: z.number().int().optional(),
    }),
  ),
  hint: z.string(),
});

const groupSchema = z.looseObject({
  score: z.enum(SCORE_COLORS),
  rules: z.array(ruleSchema),
});

/** Output schema for the article check (MCP). */
export const articleCheckSchema = z.looseObject({
  seo: groupSchema,
  readability: groupSchema,
  stats: z.looseObject({
    words: z.number(),
    sentences: z.number(),
    paragraphs: z.number(),
    images: z.number(),
    internalLinks: z.number(),
    outboundLinks: z.number(),
    keyphraseCount: z.number(),
    density: z.number(),
  }),
}) satisfies z.ZodType<ArticleCheck>;
