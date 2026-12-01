import { sortBy } from "remeda";
import { z } from "zod";
import { getAiAds } from "@/server/features/ai-visibility/services/aiAds";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { aiEngineSchema } from "@/types/schemas/ai-visibility";

const DAY_MS = 86_400_000;
const DEFAULT_RANGE_DAYS = 28;
const PLACEMENT_CAP = 100;
const TEXT_LIST_LIMIT = 5;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const inputSchema = {
  projectId: projectIdSchema,
  engine: aiEngineSchema
    .default("google_ai_overview")
    .describe(
      "AI engine to read ads for. Only google_ai_overview and google_ai_mode expose ads.",
    ),
  from: day
    .optional()
    .describe("First day (YYYY-MM-DD, UTC). Defaults to 28 days before `to`."),
  to: day.optional().describe("Last day (YYYY-MM-DD, UTC). Defaults to today."),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

function dayString(date: Date) {
  return date.toISOString().slice(0, 10);
}

export const getAiAdsTool = {
  name: "get_ai_ads",
  config: {
    title: "Get AI ads",
    description:
      "See who pays to appear next to AI answers for the project's tracked prompts: advertisers, ad creatives, how many prompts are monetized, new advertisers, and each ad placement. Only Google AI Overview and Google AI Mode expose ads; other engines report that ads are not collected. History starts when Track ads is turned on (save_ai_visibility_tracker with trackAds: true), so earlier periods have no data. Uses no credits.",
    inputSchema,
    outputSchema: z.looseObject({
      engine: z.string(),
      collected: z.boolean(),
      monetized: z
        .looseObject({ n: z.number(), total: z.number() })
        .optional()
        .describe("Absent when ads are not collected."),
      advertisers: z
        .number()
        .optional()
        .describe("Absent when ads are not collected."),
      creatives: z
        .looseObject({ n: z.number(), delta: z.number() })
        .optional()
        .describe("Absent when ads are not collected."),
      newAdvertisers: z
        .number()
        .optional()
        .describe("Absent when ads are not collected."),
      insights: z
        .array(z.looseObject({ kind: z.string(), text: z.string() }))
        .optional()
        .describe("Absent when ads are not collected."),
      placements: z
        .array(z.looseObject({ advertiserDomain: z.string() }))
        .optional()
        .describe("Absent when ads are not collected."),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const to = args.to ?? dayString(new Date());
    const from =
      args.from ??
      dayString(new Date(Date.parse(to) - (DEFAULT_RANGE_DAYS - 1) * DAY_MS));
    const result = await getAiAds({
      projectId: args.projectId,
      engine: args.engine,
      from,
      to,
    });
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/ai-ads`,
    );
    if (!result.collected) {
      return mcpResponse({
        text: `Ads are not collected for ${result.engine} in this period. Only Google AI Overview and Google AI Mode expose ads, and only after Track ads is turned on.`,
        meta,
        structuredContent: {
          engine: result.engine,
          from: result.from,
          to: result.to,
          collected: false,
        },
      });
    }

    const structuredContent = {
      ...result,
      placements: result.placements.slice(0, PLACEMENT_CAP),
    };

    const counts = new Map<string, number>();
    for (const p of result.placements) {
      counts.set(p.advertiserDomain, (counts.get(p.advertiserDomain) ?? 0) + 1);
    }
    const top = sortBy([...counts.entries()], [([, n]) => n, "desc"]).slice(
      0,
      TEXT_LIST_LIMIT,
    );
    const delta = result.creatives.delta;
    const lines = [
      `AI ads on ${result.engine}, ${result.from} to ${result.to}: ${result.monetized.n} of ${result.monetized.total} prompts monetized.`,
      `${result.advertisers} advertisers, ${result.creatives.n} creatives (${delta >= 0 ? "+" : ""}${delta} vs the previous period), ${result.newAdvertisers} new advertisers.`,
      ...result.insights.map((i) => i.text),
      ...(top.length > 0
        ? [
            "Top advertisers by placements:",
            ...top.map(([domain, n]) => `- ${domain}: ${n}`),
          ]
        : []),
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta,
      structuredContent,
    });
  }),
};
