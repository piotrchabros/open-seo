import { generateText, Output } from "ai";
import { z } from "zod";
import { billOpenRouterStep } from "@/server/billing/openRouterSpend";
import { withResearchAdmission } from "@/server/billing/researchSpend";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import {
  buildChatAgentModel,
  requireOpenRouterAccess,
} from "@/server/lib/openrouter";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import {
  UNVERIFIED_MARK_CLOSE,
  UNVERIFIED_MARK_OPEN,
} from "@/types/schemas/content";

// `items` exists because the structure check needs a list or table, and a list
// cannot sit inside an inline <mark>.
const paragraphSchema = z.object({
  text: z.string().max(3000),
  items: z.array(z.string().max(500)).max(12),
  sourceIds: z.array(z.string()).max(10),
});
export const articleSchema = z.object({
  title: z.string().max(200),
  sections: z
    .array(
      z.object({
        heading: z.string().max(200),
        paragraphs: z.array(paragraphSchema).min(1).max(12),
      }),
    )
    .min(1)
    .max(15),
});
export type ArticleOutput = z.infer<typeof articleSchema>;

export type ArticleJob = {
  projectId: string;
  itemId: string;
  customer: BillingCustomerContext;
};

/** One line, with no marker the model wrote that could close or open ours. */
const inline = (text: string) =>
  text
    .replace(/<\/mark>|<mark/gi, "")
    .replace(/\s*\n\s*/g, " ")
    .trim();

/**
 * Paragraphs and list items no sent source supports are wrapped in
 * <mark data-unverified>, which stays a visible highlight in most CMSs.
 * Source ids the model invented do not count.
 */
export function renderMarkdown(
  output: ArticleOutput,
  validIds: Set<string>,
): string {
  const blocks = [`# ${inline(output.title)}`];
  for (const section of output.sections) {
    blocks.push(`## ${inline(section.heading)}`);
    for (const paragraph of section.paragraphs) {
      const verified = paragraph.sourceIds.some((id) => validIds.has(id));
      const mark = (text: string) =>
        verified
          ? text
          : `${UNVERIFIED_MARK_OPEN}${text}${UNVERIFIED_MARK_CLOSE}`;
      const text = inline(paragraph.text);
      if (text) blocks.push(mark(text));
      const items = paragraph.items.map(inline).filter(Boolean);
      if (items.length)
        blocks.push(items.map((item) => `- ${mark(item)}`).join("\n"));
    }
  }
  return `${blocks.join("\n\n")}\n`;
}

/** One model call, billed as used. */
export async function generateBilled<S extends z.ZodType>(
  job: ArticleJob,
  schema: S,
  system: string,
  operation: "article_generation" | "article_optimization" | "article_revision",
  input: unknown,
): Promise<z.infer<S>> {
  // Throws INSUFFICIENT_CREDITS when credits ran out, so the fail path runs.
  const result = await withResearchAdmission(
    job.customer,
    "You need usage credits to generate articles.",
    async () =>
      generateText({
        model: buildChatAgentModel(
          await requireOpenRouterAccess(),
          await getOptionalEnvValue("OPENROUTER_MODEL"),
          "low",
        ),
        output: Output.object({ schema }),
        maxOutputTokens: 8000,
        abortSignal: AbortSignal.timeout(240_000),
        system,
        prompt: JSON.stringify(input),
        // Admitted above, so settle the actual cost even if credits ran out since.
        onStepFinish: billOpenRouterStep(
          { ...job.customer, projectId: job.projectId },
          "content_generation",
          operation,
        ),
      }),
  );
  return schema.parse(result.output);
}
