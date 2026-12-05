import { type BillingCustomerContext } from "@/server/billing/subscription";
import { assertPaidAiSearchPlan } from "@/server/features/ai-search/services/access";
import { AUDIT_LIMITS } from "@/server/features/audit/services/audit-capacity";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { buildLlmTarget, type LlmPlatform } from "@/server/lib/dataforseo";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { MIN_AUDIT_PAGES } from "@/shared/audit-limits";
import {
  estimateRenderingCredits,
  renderingHoldCredits,
} from "@/shared/audit-rendering";
import { creditsForProviderUsd } from "@/shared/billing";
import {
  getKeywordDataProvider,
  resolveLabsMarket,
  resolveMarket,
} from "@/shared/keyword-locations";
import {
  WEBSITE_AUDIT_DEFAULT_PAGES,
  type WebsiteAuditEstimate,
  type WebsiteAuditStartInput,
} from "@/types/schemas/websiteAudit";

// Prices a website audit before anything starts. The calls priced here are
// the ones websiteAuditStart.ts makes, so the two share their sizes.

type Project = {
  domain: string | null;
  locationCode: number;
  languageCode: string;
};

export type EstimateContext = {
  billing: BillingCustomerContext;
  project: Project;
};

// Lighthouse runs on up to 10 sampled pages, each on mobile and desktop.
const LIGHTHOUSE_RUNS = 20;
export const RANKED_KEYWORDS_FETCHED = 100;
export const COMPETITORS_LIMIT = 10;
// research_keywords' default; each blend leg fetches half of it.
export const RESEARCH_RESULT_LIMIT = 150;
// getBrandLookup asks two platforms, each for aggregated metrics, top pages
// and 100 mention rows, plus one comparison per platform with competitors.
const BRAND_LOOKUP_PLATFORMS: LlmPlatform[] = ["chat_gpt", "google"];
const BRAND_LOOKUP_MENTIONS = 100;

/** The site to audit: the given URL, else the project's website. */
function resolveSite(url: string | undefined, project: Project) {
  const raw =
    url?.trim() || (project.domain ? `https://${project.domain}` : null);
  if (!raw)
    throw new AppError(
      "VALIDATION_ERROR",
      "This project has no website. Pass url with the site to audit.",
    );
  const parsed = URL.canParse(raw) ? new URL(raw) : null;
  if (parsed?.protocol !== "https:" && parsed?.protocol !== "http:")
    throw new AppError(
      "VALIDATION_ERROR",
      "Use an absolute URL with its scheme, like https://example.com.",
    );
  return {
    url: raw,
    host: parsed.hostname.toLowerCase().replace(/^www\./, ""),
  };
}

/** One year back from yesterday, as the backlinks overview reads history. */
function backlinksHistoryRange() {
  const dateTo = new Date();
  dateTo.setUTCDate(dateTo.getUTCDate() - 1);
  const dateFrom = new Date(dateTo);
  dateFrom.setUTCFullYear(dateFrom.getUTCFullYear() - 1);
  return {
    dateFrom: dateFrom.toISOString().slice(0, 10),
    dateTo: dateTo.toISOString().slice(0, 10),
  };
}

function keywordResearchUsd(
  seed: string,
  market: { locationCode: number; languageCode: string },
) {
  const input = { keyword: seed, ...market, limit: RESEARCH_RESULT_LIMIT };
  if (getKeywordDataProvider(market.locationCode) === "google_ads")
    return dataforseoPricing.keywords.adsIdeas(input);
  const half = { ...input, limit: Math.ceil(RESEARCH_RESULT_LIMIT / 2) };
  return (
    dataforseoPricing.keywords.suggestions(half) +
    dataforseoPricing.keywords.ideas(half)
  );
}

function brandLookupUsd(host: string, project: Project, competitors: number) {
  const target = buildLlmTarget({ type: "domain", value: host });
  const base = {
    target,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
  };
  return BRAND_LOOKUP_PLATFORMS.reduce((sum, platform) => {
    const input = { ...base, platform };
    return (
      sum +
      dataforseoPricing.aiSearch.aggregatedMetrics(input) +
      dataforseoPricing.aiSearch.topPages(input) +
      dataforseoPricing.aiSearch.mentionsSearch({
        ...input,
        limit: BRAND_LOOKUP_MENTIONS,
      }) +
      (competitors > 0
        ? dataforseoPricing.aiSearch.crossAggregatedMetrics({
            ...input,
            groups: [{ key: host, target }],
          })
        : 0)
    );
  }, 0);
}

/** Whether the brand lookup may run; the refusal text when it may not. */
async function aiVisibilityRefusal(organizationId: string) {
  try {
    await assertPaidAiSearchPlan(organizationId, "AI visibility");
    return null;
  } catch (error) {
    if (error instanceof AppError) return error.message;
    throw error;
  }
}

/** Everything start needs to know before it spends: site, pages and price. */
export async function quoteWebsiteAudit(
  input: WebsiteAuditStartInput,
  ctx: EstimateContext,
) {
  const { url, host } = resolveSite(input.url, ctx.project);
  const [tier, hosted, aiRefusal] = await Promise.all([
    AuditService.resolveAuditLimitTier(ctx.billing),
    isHostedServerAuthMode(),
    input.includeAiVisibility
      ? aiVisibilityRefusal(ctx.billing.organizationId)
      : null,
  ]);
  const requestedPages = input.maxPages ?? WEBSITE_AUDIT_DEFAULT_PAGES;
  const maxPages = Math.max(
    MIN_AUDIT_PAGES,
    Math.min(requestedPages, AUDIT_LIMITS[tier].maxPagesPerAudit),
  );
  const labsMarket = resolveLabsMarket({}, ctx.project);
  const researchMarket = resolveMarket({}, ctx.project);
  const seeds = input.seedKeywords ?? [];
  const competitors = input.competitors ?? [];
  const runAiVisibility = input.includeAiVisibility && aiRefusal === null;

  const parts: WebsiteAuditEstimate["parts"] = [];
  if (input.runLighthouse)
    parts.push({
      label: "Lighthouse on up to 10 pages, mobile and desktop",
      usd:
        LIGHTHOUSE_RUNS *
        dataforseoPricing.lighthouse.live({ url, strategy: "mobile" }),
    });
  parts.push(
    {
      label: "Domain overview",
      usd: dataforseoPricing.domain.rankOverview({
        target: host,
        ...labsMarket,
      }),
    },
    {
      label: "Backlinks overview",
      usd:
        dataforseoPricing.backlinks.summary({ target: host }) +
        dataforseoPricing.backlinks.history({
          target: host,
          ...backlinksHistoryRange(),
        }),
    },
    {
      label: `Top ${RANKED_KEYWORDS_FETCHED} ranked keywords`,
      usd: dataforseoPricing.domain.rankedKeywords({
        target: host,
        ...labsMarket,
        limit: RANKED_KEYWORDS_FETCHED,
      }),
    },
    {
      label: "Search competitors",
      usd: dataforseoPricing.labs.serpCompetitors({
        keywords: [host],
        ...labsMarket,
        limit: COMPETITORS_LIMIT,
      }),
    },
  );
  if (seeds.length > 0)
    parts.push({
      label: `Keyword research for ${seeds.length} seed${seeds.length === 1 ? "" : "s"}`,
      usd: seeds.reduce(
        (sum, seed) => sum + keywordResearchUsd(seed, researchMarket),
        0,
      ),
    });
  if (runAiVisibility)
    parts.push({
      label: "AI visibility in ChatGPT and Google AI Overviews",
      usd: brandLookupUsd(host, ctx.project, competitors.length),
    });

  const providerUsd = parts.reduce((sum, part) => sum + part.usd, 0);
  // Rendering is billed in credits by the crawl itself; a hosted audit holds
  // its amount when it starts.
  const renderingCredits = !input.renderJavaScript
    ? 0
    : hosted
      ? renderingHoldCredits(maxPages)
      : estimateRenderingCredits(maxPages).high;
  const readinessUrls = input.pageUrls?.length || 1;

  const notes = [
    `Crawls up to ${maxPages.toLocaleString("en-US")} pages${maxPages < requestedPages ? ` (the plan's limit; ${requestedPages.toLocaleString("en-US")} were asked for)` : ""}.`,
    `The AI readiness check uses ${readinessUrls} URL${readinessUrls === 1 ? "" : "s"} of the monthly readiness allowance.`,
    ...(seeds.length > 0
      ? [
          "An obscure seed keyword can need a fallback lookup, which adds a little to its cost.",
        ]
      : []),
    ...(input.includeAiVisibility && aiRefusal
      ? [`AI visibility is skipped: ${aiRefusal}`]
      : []),
    ...(input.renderJavaScript
      ? [
          hosted
            ? `Rendering pages in a browser holds ${renderingCredits.toLocaleString("en-US")} more credits until the crawl ends.`
            : "Browser rendering is billed by your own rendering provider.",
        ]
      : []),
  ];

  return {
    url,
    host,
    tier,
    maxPages,
    labsMarket,
    researchMarket,
    runAiVisibility,
    aiRefusal,
    hosted,
    estimate: {
      providerUsd,
      credits: hosted
        ? creditsForProviderUsd(providerUsd) + renderingCredits
        : null,
      parts,
      notes,
    } satisfies WebsiteAuditEstimate,
  };
}
