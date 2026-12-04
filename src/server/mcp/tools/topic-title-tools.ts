import { z } from "zod";
import { TopicTitleService } from "@/server/features/content-plan/services/topicTitles";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { creditsForProviderUsd } from "@/shared/billing";
import type { TitleSuggestion } from "@/types/schemas/contentPlan";

const inputSchema = {
  projectId: projectIdSchema,
  topicId: z.string().min(1).describe("Topic id from get_content_topics."),
  polish: z
    .boolean()
    .optional()
    .describe(
      "Rewrite the rule titles with a language model. Paid; without confirm it only previews the cost.",
    ),
  confirm: z
    .boolean()
    .optional()
    .describe(
      "Set true with polish only after the user has confirmed the cost.",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

function titleLine(t: TitleSuggestion): string {
  const data =
    t.volume !== null
      ? `${t.volume} searches/mo`
      : t.impressions !== null
        ? `${t.impressions} impressions`
        : "no data";
  return `${t.title} — ${t.keyword} (${data})`;
}

export const suggestArticleTitlesTool = {
  name: "suggest_article_titles",
  config: {
    title: "Suggest article titles",
    description:
      "Suggest up to 3 article titles for a content plan topic, built from its keywords with the most monthly search volume in the project's market (Search Console impressions when volumes are missing), skipping keywords that repeat another's words. Built by rules by default: free, and buys no keyword data. polish: true rewrites them with a language model, which is paid and needs the user's confirmation; without confirm: true it only previews the cost. To write one, pass its title, its keyword and this topicId to generate_article: the keyword becomes the article's focus keyphrase and the article is linked to the topic with its brief.",
    inputSchema,
    outputSchema: z.looseObject({
      titles: z.array(
        z.looseObject({
          title: z.string(),
          keyword: z.string(),
          volume: z.number().nullable(),
          impressions: z.number().nullable(),
          polished: z.boolean(),
        }),
      ),
      volumesMissing: z.boolean(),
      polishEstimateUsd: z.number().nullable().optional(),
      costUsd: z.number().optional(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const { titles, volumesMissing, polishEstimateUsd } =
      await TopicTitleService.getTopicTitles({
        projectId: args.projectId,
        topicId: args.topicId,
      });
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/content`,
      { tab: "topics" },
    );
    const price =
      polishEstimateUsd === null
        ? null
        : (await isHostedServerAuthMode())
          ? `${creditsForProviderUsd(polishEstimateUsd)} credits`
          : `$${polishEstimateUsd}`;

    if (args.polish && args.confirm && polishEstimateUsd !== null) {
      const polished = await TopicTitleService.polishTopicTitles({
        customer: { ...context.billing, projectId: args.projectId },
        topicId: args.topicId,
        maxCostUsd: polishEstimateUsd,
      });
      const kept = polished.titles.filter((t) => !t.polished).length;
      const polishedLines = polished.titles.map(titleLine);
      if (kept > 0) {
        polishedLines.push(`${kept} kept the rule title.`);
      }
      return mcpResponse({
        text: polishedLines.join("\n"),
        meta,
        structuredContent: {
          titles: polished.titles,
          volumesMissing,
          costUsd: polished.costUsd,
        },
      });
    }

    const lines =
      titles.length > 0
        ? titles.map(titleLine)
        : ["This topic has no keywords to suggest titles from."];
    if (titles.length > 0 && volumesMissing) {
      lines.push(
        "Search volumes are missing for some keywords, so the order uses Search Console impressions where it can.",
      );
    }
    if (titles.length === 0) {
      // Nothing to polish; the line above already says why.
    } else if (args.polish && polishEstimateUsd === null) {
      lines.push("No language model is set up to polish titles.");
    } else if (args.polish) {
      lines.push(
        `Polishing costs up to ${price}. After the user confirms, call again with polish: true and confirm: true.`,
      );
    } else if (price !== null) {
      lines.push(
        `Polishing with a language model costs up to ${price}; call again with polish: true.`,
      );
    }
    return mcpResponse({
      text: lines.join("\n"),
      meta,
      structuredContent: { titles, volumesMissing, polishEstimateUsd },
    });
  }),
};
