import { z } from "zod";
import { TopicTitleService } from "@/server/features/content-plan/services/topicTitles";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import type { TitleSuggestion } from "@/types/schemas/contentPlan";

const inputSchema = {
  projectId: projectIdSchema,
  topicId: z.string().min(1).describe("Topic id from get_content_topics."),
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
      "Suggest up to 3 article titles for a content plan topic, built from its keywords with the most monthly search volume in the project's market (Search Console impressions when volumes are missing), skipping keywords that repeat another's words. Built by rules, no model: uses no credits and buys no keyword data. Pass a title to generate_article to write it.",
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
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const { titles, volumesMissing } = await TopicTitleService.getTopicTitles({
      projectId: args.projectId,
      topicId: args.topicId,
    });
    const lines =
      titles.length > 0
        ? titles.map(titleLine)
        : ["This topic has no keywords to suggest titles from."];
    if (titles.length > 0 && volumesMissing) {
      lines.push(
        "Search volumes are missing for some keywords, so the order uses Search Console impressions where it can.",
      );
    }
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/content`,
        { tab: "topics" },
      ),
      structuredContent: { titles, volumesMissing },
    });
  }),
};
