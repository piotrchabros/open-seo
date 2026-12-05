import { sortBy } from "remeda";
import { checkUsageCreditsDepleted } from "@/server/billing/subscription";
import { getBrandLookup } from "@/server/features/ai-search/services/brandLookup";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { BacklinksService } from "@/server/features/backlinks/services/BacklinksService";
import { mapKeywordItem } from "@/server/features/domain/services/domainKeywordMapper";
import { DomainService } from "@/server/features/domain/services/DomainService";
import { KeywordResearchService } from "@/server/features/keywords/services/KeywordResearchService";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import {
  COMPETITORS_LIMIT,
  quoteWebsiteAudit,
  RANKED_KEYWORDS_FETCHED,
  RESEARCH_RESULT_LIMIT,
  type EstimateContext,
} from "@/server/features/website-audit/services/websiteAuditQuote";
import { createDataforseoClient } from "@/server/lib/dataforseo";
import { AppError } from "@/server/lib/errors";
import { toolErrorMessage } from "@/server/mcp/tool-error-message";
import type {
  WebsiteAuditEstimate,
  WebsiteAuditStartInput,
  WebsiteAuditStartResult,
} from "@/types/schemas/websiteAudit";

type StartContext = EstimateContext & { actorUserId: string };

type Visibility = WebsiteAuditStartResult["visibility"];
type RankedKeyword = NonNullable<Visibility["rankedKeywords"]>[number];

const RANKED_KEYWORDS_TOP = 20;
const RANKED_KEYWORDS_NEAR_TOP = 10;
const COMPETITOR_KEYWORDS = 20;
const IDEAS_PER_SEED = 15;
const AI_LIST_LIMIT = 10;

const ESTIMATE_CHANGED =
  "The estimate changed. Review the new cost before starting.";

/** Free: prices the audit and starts nothing. */
export async function estimateWebsiteAudit(
  input: WebsiteAuditStartInput,
  ctx: EstimateContext,
): Promise<WebsiteAuditEstimate> {
  return (await quoteWebsiteAudit(input, ctx)).estimate;
}

/** Top keywords by traffic, then the ones just short of the top three. */
function pickRankedKeywords(rows: RankedKeyword[]) {
  const top = rows.slice(0, RANKED_KEYWORDS_TOP);
  const nearTop = sortBy(
    rows
      .slice(RANKED_KEYWORDS_TOP)
      .filter((row) => row.position >= 4 && row.position <= 20),
    [(row) => row.searchVolume ?? 0, "desc"],
  ).slice(0, RANKED_KEYWORDS_NEAR_TOP);
  return [...top, ...nearTop];
}

const isOwnDomain = (domain: string, host: string) => {
  const bare = domain.toLowerCase().replace(/^www\./, "");
  return bare === host || bare.endsWith(`.${host}`);
};

/**
 * Starts the crawl, then the readiness check and every paid lookup. A crawl
 * refusal throws before anything is spent; a failed lookup leaves its section
 * null and adds an errors entry.
 */
export async function startWebsiteAudit(
  input: WebsiteAuditStartInput,
  ctx: StartContext,
): Promise<WebsiteAuditStartResult> {
  if (input.maxCostUsd === undefined)
    throw new AppError(
      "VALIDATION_ERROR",
      "Confirm the estimate first: pass maxCostUsd.",
    );
  const q = await quoteWebsiteAudit(input, ctx);
  if (
    Math.round(q.estimate.providerUsd * 1e6) >
    Math.round(input.maxCostUsd * 1e6)
  )
    throw new AppError("VALIDATION_ERROR", ESTIMATE_CHANGED);
  // Only a depleted balance refuses: the estimate is an upper bound.
  if (q.hosted && (await checkUsageCreditsDepleted(ctx.billing)).depleted)
    throw new AppError(
      "INSUFFICIENT_CREDITS",
      "Not enough credits to run a website audit.",
    );

  const { auditId: siteAuditId } = await AuditService.startAudit({
    actorUserId: ctx.actorUserId,
    billingCustomer: ctx.billing,
    projectId: input.projectId,
    startUrl: q.url,
    maxPages: q.maxPages,
    lighthouseStrategy: input.runLighthouse ? "auto" : "none",
    limitTier: q.tier,
    renderJavaScript: input.renderJavaScript,
  });

  const errors: WebsiteAuditStartResult["errors"] = [];
  const client = createDataforseoClient(ctx.billing);
  const seeds = input.seedKeywords ?? [];

  const rankedTask = client.domain
    .rankedKeywords({
      target: q.host,
      ...q.labsMarket,
      limit: RANKED_KEYWORDS_FETCHED,
      orderBy: ["ranked_serp_element.serp_item.etv,desc"],
      itemTypes: ["organic"],
    })
    .then((page) =>
      page.items.flatMap((item): RankedKeyword[] => {
        const row = mapKeywordItem(item);
        if (!row || row.position == null) return [];
        return [
          {
            keyword: row.keyword,
            position: row.position,
            searchVolume: row.searchVolume,
            url: row.url ?? "",
            etv: row.traffic,
          },
        ];
      }),
    );

  // Compared on the keywords the site earns traffic from, else the seeds.
  const competitorsTask = rankedTask
    .catch((): RankedKeyword[] => [])
    .then(async (ranked) => {
      const keywords = ranked.length
        ? ranked.slice(0, COMPETITOR_KEYWORDS).map((row) => row.keyword)
        : seeds;
      if (keywords.length === 0)
        throw new AppError(
          "VALIDATION_ERROR",
          "No ranked or seed keywords to compare competitors on.",
        );
      const rows = await client.labs.serpCompetitors({
        keywords,
        ...q.labsMarket,
        itemTypes: ["organic"],
        limit: COMPETITORS_LIMIT,
      });
      return rows
        .filter((row) => row.domain && !isOwnDomain(row.domain, q.host))
        .map((row) => ({
          domain: row.domain ?? "",
          avgPosition: row.avg_position ?? null,
          keywords: row.keywords_count ?? null,
        }));
    });

  const opportunitiesTask = async () => {
    if (seeds.length === 0) return null;
    const settled = await Promise.allSettled(
      seeds.map((seed) =>
        KeywordResearchService.research(
          {
            projectId: input.projectId,
            keywords: [seed],
            ...q.researchMarket,
            resultLimit: RESEARCH_RESULT_LIMIT,
            mode: "auto",
            clickstream: false,
            groupKeywords: false,
          },
          ctx.billing,
        ),
      ),
    );
    return settled.flatMap((result, i) => {
      if (result.status === "rejected") {
        errors.push({
          section: `opportunities: ${seeds[i]}`,
          message: toolErrorMessage(result.reason),
        });
        return [];
      }
      const ideas = sortBy(result.value.rows, [
        (row) => row.searchVolume ?? 0,
        "desc",
      ]).slice(0, IDEAS_PER_SEED);
      return [
        {
          seed: seeds[i],
          ideas: ideas.map((row) => ({
            keyword: row.keyword,
            searchVolume: row.searchVolume,
            difficulty: row.keywordDifficulty,
          })),
        },
      ];
    });
  };

  const aiVisibilityTask = async () => {
    if (!q.runAiVisibility) return null;
    const lookup = await getBrandLookup(
      {
        projectId: input.projectId,
        query: q.host,
        competitors: input.competitors ?? [],
        locationCode: ctx.project.locationCode,
        languageCode: ctx.project.languageCode,
      },
      ctx.billing,
    );
    return {
      totalMentions: lookup.totalMentions,
      perPlatform: lookup.perPlatform,
      topQueries: lookup.topQueries.slice(0, AI_LIST_LIMIT),
      topPages: lookup.topPages.slice(0, AI_LIST_LIMIT),
      shareOfVoice: lookup.shareOfVoice,
    };
  };

  const [
    readiness,
    overview,
    backlinks,
    rankedKeywords,
    competitors,
    opportunities,
    aiVisibility,
  ] = await Promise.allSettled([
    ReadinessService.startAudit({
      customer: { ...ctx.billing, projectId: input.projectId },
      urls: input.pageUrls?.length ? input.pageUrls : [q.url],
    }),
    DomainService.getOverview(
      { projectId: input.projectId, domain: q.host, ...q.labsMarket },
      ctx.billing,
    ).then((result) => ({
      organicTraffic: result.organicTraffic,
      organicKeywords: result.organicKeywords,
    })),
    BacklinksService.profileOverview({ target: q.host }, ctx.billing).then(
      ({ overview: { summary } }) => ({
        backlinks: summary.backlinks,
        referringDomains: summary.referringDomains,
        rank: summary.rank,
      }),
    ),
    rankedTask.then(pickRankedKeywords),
    competitorsTask,
    opportunitiesTask(),
    aiVisibilityTask(),
  ]);

  const settled = <T>(section: string, result: PromiseSettledResult<T>) => {
    if (result.status === "fulfilled") return result.value;
    console.error(`website-audit.${section} failed:`, result.reason);
    errors.push({ section, message: toolErrorMessage(result.reason) });
    return null;
  };

  const visibility: Visibility = {
    overview: settled("overview", overview),
    backlinks: settled("backlinks", backlinks),
    rankedKeywords: settled("rankedKeywords", rankedKeywords),
    competitors: settled("competitors", competitors),
    opportunities: settled("opportunities", opportunities),
    aiVisibility: settled("aiVisibility", aiVisibility),
  };
  const readinessAuditId = settled("readiness", readiness)?.auditId ?? null;
  if (input.includeAiVisibility && q.aiRefusal)
    errors.push({ section: "aiVisibility", message: q.aiRefusal });

  return {
    url: q.url,
    siteAuditId,
    readinessAuditId,
    maxPages: q.maxPages,
    visibility,
    errors,
  };
}
