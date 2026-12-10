import { sortBy, uniqueBy } from "remeda";
import { checkUsageCreditsDepleted } from "@/server/billing/subscription";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { mapKeywordItem } from "@/server/features/domain/services/domainKeywordMapper";
import { KeywordResearchService } from "@/server/features/keywords/services/KeywordResearchService";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { WebsiteAuditRepository } from "@/server/features/website-audit/repositories/WebsiteAuditRepository";
import { probeSiteSecurity } from "@/server/features/website-audit/services/siteSecurityProbe";
import { wordStems } from "@/server/features/website-audit/services/wordStems";
import { startAuditAiVisibility } from "@/server/features/website-audit/services/websiteAuditAiStart";
import {
  fetchBacklinkProfile,
  withCompetitorBacklinks,
} from "@/server/features/website-audit/services/websiteAuditBacklinks";
import {
  COMPETITORS_FETCHED,
  COMPETITORS_LIMIT,
  quoteWebsiteAudit,
  RANKED_KEYWORDS_FETCHED,
  RESEARCH_RESULT_LIMIT,
  type EstimateContext,
} from "@/server/features/website-audit/services/websiteAuditQuote";
import {
  fetchAiOverviewCitations,
  fetchRankOverview,
  withCompetitorRankings,
} from "@/server/features/website-audit/services/websiteAuditVisibility";
import { createDataforseoClient } from "@/server/lib/dataforseo";
import { AppError, describeError } from "@/server/lib/errors";
import { toolErrorMessage } from "@/server/mcp/tool-error-message";
import { isGenericPlatformHost } from "@/shared/directory-hosts";
import type { ContextAuthor } from "@/types/schemas/projectContext";
import type {
  WebsiteAuditEstimate,
  WebsiteAuditStartInput,
  WebsiteAuditStartResult,
} from "@/types/schemas/websiteAudit";

type StartContext = EstimateContext & {
  actorUserId: string;
  /** Who a competitor saved for AI answer matching is attributed to. */
  author?: ContextAuthor;
};

type Visibility = WebsiteAuditStartResult["visibility"];
type RankedKeyword = NonNullable<Visibility["rankedKeywords"]>[number];

const RANKED_KEYWORDS_TOP = 20;
const RANKED_KEYWORDS_NEAR_TOP = 10;
const COMPETITOR_KEYWORDS = 20;
const IDEAS_PER_SEED = 15;
// Shared with the estimate's note for an AI part that cannot run.
const AI_SKIPPED_NOTE = "AI visibility is skipped: ";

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

const roundTo = (value: number, digits: number) =>
  Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Keyword research also returns ideas that share one generic word with the
 * seed: for "maszyna do lodów włoskich" it listed "maszyna do popcornu" and
 * "myjnia samoobsługowa". An idea is kept when it shares two of the seed's
 * words (inflected forms count), or the only one a one-word seed has.
 */
function isRelatedToSeed(keyword: string, seed: string): boolean {
  const seedStems = new Set(wordStems(seed));
  const shared = new Set(
    wordStems(keyword).filter((stem) => seedStems.has(stem)),
  ).size;
  return shared >= Math.min(2, seedStems.size);
}

const isOwnDomain = (domain: string, host: string) => {
  const bare = domain.toLowerCase().replace(/^www\./, "");
  return bare === host || bare.endsWith(`.${host}`);
};

/**
 * Starts the crawl, then the readiness check and every paid lookup, and stores
 * what they return. A crawl refusal throws before anything is spent; a failed
 * lookup leaves its section null and adds an errors entry.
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
  // Stored before the paid lookups, so a failed insert spends nothing more.
  const websiteAuditId = crypto.randomUUID();
  await WebsiteAuditRepository.create({
    id: websiteAuditId,
    projectId: input.projectId,
    url: q.url,
    host: q.host,
    ...q.labsMarket,
    maxPages: q.maxPages,
    siteAuditId,
    estimatedCostUsd: q.estimate.providerUsd,
    capUsd: input.maxCostUsd,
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
            etv: row.traffic === null ? null : roundTo(row.traffic, 1),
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
        limit: COMPETITORS_FETCHED,
      });
      return rows
        .filter(
          (row) =>
            row.domain &&
            !isOwnDomain(row.domain, q.host) &&
            !isGenericPlatformHost(row.domain),
        )
        .slice(0, COMPETITORS_LIMIT)
        .map((row) => ({
          domain: row.domain ?? "",
          avgPosition: row.avg_position ?? null,
          sharedKeywords: row.keywords_count ?? null,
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
      const ideas = sortBy(
        result.value.rows.filter((row) =>
          isRelatedToSeed(row.keyword, seeds[i]),
        ),
        [(row) => row.searchVolume ?? 0, "desc"],
      ).slice(0, IDEAS_PER_SEED);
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

  const aiVisibilityTask = async (): Promise<Visibility["aiVisibility"]> => {
    if (!input.includeAiVisibility) return null;
    if (!q.aiPlan) {
      const note = q.estimate.notes.find((n) => n.startsWith(AI_SKIPPED_NOTE));
      return {
        status: "skipped",
        note: note?.slice(AI_SKIPPED_NOTE.length) ?? null,
        trackerId: null,
        runId: null,
        engines: [],
        prompts: [],
        brandAnalysisPlanned: false,
      };
    }
    const started = await startAuditAiVisibility(
      {
        plan: q.aiPlan,
        projectId: input.projectId,
        websiteAuditId,
        market: {
          locationCode: ctx.project.locationCode,
          languageCode: ctx.project.languageCode,
        },
        competitors: input.competitors ?? [],
        serpCompetitors: competitorsTask.then(
          (rows) => rows.map((row) => row.domain),
          () => [],
        ),
        author: ctx.author ?? "mcp",
      },
      ctx.billing,
    );
    if (started.status === "failed")
      errors.push({
        section: "aiVisibility",
        message: started.note ?? "The AI visibility check did not start.",
      });
    return started;
  };

  const [
    readiness,
    overview,
    backlinks,
    rankedKeywords,
    competitors,
    opportunities,
    aiOverview,
    aiVisibility,
    securityProbe,
  ] = await Promise.allSettled([
    ReadinessService.startAudit({
      customer: { ...ctx.billing, projectId: input.projectId },
      urls: input.pageUrls?.length ? input.pageUrls : [q.url],
    }),
    fetchRankOverview(client, q.host, q.labsMarket),
    fetchBacklinkProfile(client, q.host, ctx.billing),
    rankedTask.then(pickRankedKeywords),
    competitorsTask
      .then((rows) =>
        withCompetitorRankings(client, rows, q.labsMarket, errors),
      )
      .then((rows) => withCompetitorBacklinks(client, rows, errors)),
    opportunitiesTask(),
    fetchAiOverviewCitations(client, q.host, q.labsMarket),
    aiVisibilityTask(),
    probeSiteSecurity(q.url, input.pageUrls ?? []),
  ]);

  const settled = <T>(section: string, result: PromiseSettledResult<T>) => {
    if (result.status === "fulfilled") return result.value;
    console.error(`website-audit.${section} failed:`, result.reason);
    errors.push({ section, message: toolErrorMessage(result.reason) });
    return null;
  };

  const visibility: Visibility = {
    overview: settled("overview", overview),
    aiOverview: settled("aiOverview", aiOverview),
    backlinks: settled("backlinks", backlinks),
    rankedKeywords: settled("rankedKeywords", rankedKeywords),
    competitors: settled("competitors", competitors),
    opportunities: settled("opportunities", opportunities),
    aiVisibility: settled("aiVisibility", aiVisibility),
  };
  const readinessAuditId = settled("readiness", readiness)?.auditId ?? null;
  const shown = new Set(visibility.rankedKeywords ?? []);
  // The ranked keywords the visibility part leaves out, kept for the
  // cannibalization check; a failed lookup was already reported above.
  const rankedMore = (await rankedTask.catch((): RankedKeyword[] => [])).filter(
    (row) => !shown.has(row),
  );
  const security = settled("security", securityProbe);

  try {
    await WebsiteAuditRepository.saveStartData(websiteAuditId, {
      readinessAuditId,
      visibility,
      rankedMore,
      security,
      // The errors table holds one row per section.
      errors: uniqueBy(errors, (error) => error.section),
    });
  } catch (error) {
    // The lookups are already paid for, so their result is still returned.
    console.error(
      `[website-audit] ${websiteAuditId} storage: ${describeError(error)}`,
    );
    errors.push({ section: "storage", message: toolErrorMessage(error) });
  }

  return {
    websiteAuditId,
    url: q.url,
    siteAuditId,
    readinessAuditId,
    maxPages: q.maxPages,
    visibility,
    security,
    errors,
  };
}
