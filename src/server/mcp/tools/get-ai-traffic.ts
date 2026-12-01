import { z } from "zod";
import { TrafficService } from "@/server/features/traffic/services/TrafficService";
import type { TrafficCrawlHealth } from "@/server/features/traffic/services/TrafficService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";

const DAY_MS = 86_400_000;
const DEFAULT_RANGE_DAYS = 28;
const SITEMAP_ROW_CAP = 200;
const TEXT_LIST_LIMIT = 5;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const inputSchema = {
  projectId: projectIdSchema,
  from: day
    .optional()
    .describe("First day (YYYY-MM-DD, UTC). Defaults to 28 days before `to`."),
  to: day
    .optional()
    .describe(
      "Last day (YYYY-MM-DD, UTC). Defaults to yesterday, the latest day with complete data.",
    ),
  view: z
    .enum(["overview", "ai", "seo", "sitemap"])
    .default("overview")
    .describe(
      "overview: AI bot visits over time, platform share, and Google Analytics AI referrals. ai: AI bot traffic by platform, top pages, assistant page fetches, and crawl health. seo: search-engine crawler traffic and crawl health. sitemap: which sitemap URLs bots visited recently, went stale, or never visited (ignores from/to).",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

function dayString(date: Date) {
  return date.toISOString().slice(0, 10);
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function crawlHealthLines(health: TrafficCrawlHealth) {
  const warnings = (["3xx", "4xx", "5xx"] as const).filter(
    (key) => health.warnings[key],
  );
  const rates = `2xx ${percent(health.rates[2])}, 3xx ${percent(health.rates[3])}, 4xx ${percent(health.rates[4])}, 5xx ${percent(health.rates[5])}`;
  return [
    `Crawl responses: ${rates}`,
    ...(warnings.length > 0
      ? [`Crawl-health warnings: ${warnings.join(", ")} rates are high.`]
      : []),
    ...health.problems
      .slice(0, TEXT_LIST_LIMIT)
      .map(
        (p) =>
          `Problem: ${p.status} ${p.path} (${p.name}, ${p.hits} hits)${p.redirectTo ? ` -> ${p.redirectTo}` : ""}`,
      ),
  ];
}

function topPageLines(pages: { path: string; hits: number }[]) {
  return pages.length > 0
    ? [
        "Top pages:",
        ...pages.slice(0, TEXT_LIST_LIMIT).map((p) => `- ${p.path}: ${p.hits}`),
      ]
    : [];
}

export const getAiTrafficTool = {
  name: "get_ai_traffic",
  config: {
    title: "Get AI traffic",
    description:
      "Read bot traffic to the project's website from its server-side bot logs: how often AI crawlers and assistants (GPTBot, ChatGPT-User, ClaudeBot, PerplexityBot and others) and search-engine crawlers visit, which pages they fetch, how their requests are answered (2xx/3xx/4xx/5xx), and which sitemap URLs they have or have not visited. Choose a view: overview, ai, seo, or sitemap. Needs the site connected under Traffic in the OpenSEO app; otherwise it returns a not-found error. Data runs through yesterday (UTC) and is kept 30 days. Uses no credits. Visits from bots with no published verification method (such as Anthropic's) are counted and marked unverifiable; spoofed visits are excluded. For visitors referred from AI assistants, the overview view includes Google Analytics data when available; for AI answers about the brand, use get_ai_visibility_results.",
    inputSchema,
    outputSchema: z.looseObject({
      view: z.enum(["overview", "ai", "seo", "sitemap"]),
      dataUntil: z.string().optional(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const scope = {
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
    };
    const to = args.to ?? dayString(new Date(Date.now() - DAY_MS));
    const from =
      args.from ??
      dayString(new Date(Date.parse(to) - (DEFAULT_RANGE_DAYS - 1) * DAY_MS));
    const range = { from, to };
    const meta = (path: string) =>
      buildProjectMeta(context, args.projectId, `/p/${args.projectId}${path}`);

    if (args.view === "sitemap") {
      const result = await TrafficService.getSitemapCoverage(scope, {});
      const rows = result.rows.slice(0, SITEMAP_ROW_CAP);
      const { total, recent, stale, never } = result.totals;
      const lines = [
        `Sitemap ${result.sitemapUrl ?? "(none)"}, synced ${result.syncedAt ?? "never"}.`,
        `${total} URLs: ${recent} visited by bots in the last 7 days, ${stale} older, ${never} never.`,
        ...(rows.length < result.rows.length
          ? [`Showing the first ${rows.length} of ${result.rows.length} rows.`]
          : []),
        ...rows
          .filter((r) => r.status !== "recent")
          .slice(0, TEXT_LIST_LIMIT)
          .map((r) => `- ${r.status}: ${r.path}`),
      ];
      return mcpResponse({
        text: lines.join("\n"),
        meta: meta("/traffic/seo"),
        structuredContent: { view: "sitemap" as const, ...result, rows },
      });
    }

    if (args.view === "seo") {
      const result = await TrafficService.getSeoCrawlers(scope, range);
      const lines = [
        `Search crawler traffic ${from} to ${to} (data until ${result.dataUntil}): ${result.totals.visits} visits to ${result.totals.uniquePages} pages, ${result.totals.avgPerDay.toFixed(1)}/day${result.totals.peak ? `, peak ${result.totals.peak.hits} on ${result.totals.peak.day}` : ""}.`,
        ...result.crawlers
          .slice(0, TEXT_LIST_LIMIT)
          .map(
            (c) =>
              `- ${c.name} (${c.operator}): ${c.hits} (${percent(c.share)})`,
          ),
        ...topPageLines(result.topPages),
        ...crawlHealthLines(result.crawlHealth),
      ];
      return mcpResponse({
        text: lines.join("\n"),
        meta: meta("/traffic/seo"),
        structuredContent: { view: "seo" as const, ...result },
      });
    }

    if (args.view === "ai") {
      const result = await TrafficService.getAiTraffic(scope, range);
      const { totals, assistantFetches } = result;
      const lines = [
        `AI bot traffic ${from} to ${to} (data until ${result.dataUntil}): ${totals.visits} visits to ${totals.uniquePages} pages, ${totals.avgPerDay.toFixed(1)}/day${totals.peak ? `, peak ${totals.peak.hits} on ${totals.peak.day}` : ""}.`,
        ...(totals.unverifiableVisits > 0
          ? [
              `Includes ${totals.unverifiableVisits} visits from bots that publish no way to verify them (unverifiable).`,
            ]
          : []),
        `Estimated citations (unique pages fetched by ChatGPT-User): ${totals.estimatedCitations}.`,
        ...result.platforms
          .slice(0, TEXT_LIST_LIMIT)
          .map(
            (p) =>
              `- ${p.name} (${p.operator}): ${p.hits} (${percent(p.share)})${p.unverifiable ? " [unverifiable]" : ""}`,
          ),
        ...topPageLines(result.topPages),
        `Assistant page fetches: ${assistantFetches.potentialMentions} across ${assistantFetches.uniquePages} pages.`,
        ...crawlHealthLines(result.crawlHealth),
      ];
      return mcpResponse({
        text: lines.join("\n"),
        meta: meta("/traffic"),
        structuredContent: { view: "ai" as const, ...result },
      });
    }

    const result = await TrafficService.getOverview(scope, range);
    const { visitsOverTime } = result;
    const change = result.insights.find((i) => i.kind === "change");
    const lines = [
      `AI bot visits ${from} to ${to} (data until ${result.dataUntil}): ${visitsOverTime.total} vs ${visitsOverTime.previousTotal} in the previous period${change?.changePct != null ? ` (${change.changePct.toFixed(1)}%)` : ""}${visitsOverTime.peak ? `, peak ${visitsOverTime.peak.hits} on ${visitsOverTime.peak.day}` : ""}.`,
      ...result.platformShare
        .slice(0, TEXT_LIST_LIMIT)
        .map((p) => `- ${p.operator}: ${p.hits} (${percent(p.share)})`),
      result.latestAiVisit
        ? `Latest AI visit: ${result.latestAiVisit.name} on ${result.latestAiVisit.path} at ${result.latestAiVisit.ts}.`
        : "No AI bot visits recorded yet.",
      result.ga4 && "error" in result.ga4
        ? `Google Analytics AI referrals unavailable: ${result.ga4.error}.`
        : result.ga4
          ? "Google Analytics AI referral data is included in structuredContent."
          : "Google Analytics is not connected, so AI referral sessions are not included.",
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta: meta("/traffic"),
      structuredContent: { view: "overview" as const, ...result },
    });
  }),
};
