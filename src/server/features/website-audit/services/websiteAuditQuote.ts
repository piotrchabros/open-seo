import { type BillingCustomerContext } from "@/server/billing/subscription";
import { AUDIT_LIMITS } from "@/server/features/audit/services/audit-capacity";
import { AuditService } from "@/server/features/audit/services/AuditService";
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
import { quoteAiVisibility } from "./websiteAuditAiQuote";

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
// Marketplaces and platforms are dropped from the competitors, so a few more
// are fetched to keep about COMPETITORS_LIMIT businesses.
export const COMPETITORS_FETCHED = 20;
// research_keywords' default; each blend leg fetches half of it.
export const RESEARCH_RESULT_LIMIT = 150;
// Keywords that cite the site in AI Overviews, and the competitors whose own
// rankings are read; quoted at these sizes as upper bounds.
export const AI_OVERVIEW_KEYWORDS = 10;
export const COMPETITOR_RANKINGS = 5;
// The backlink profile: strongest referring domains, the anchor sample (the
// strongest link of each linking domain) and competitors compared.
export const TOP_REFERRING_DOMAINS = 10;
export const ANCHOR_SAMPLE_DOMAINS = 100;
export const COMPETITOR_BACKLINKS = 3;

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

/** Everything start needs to know before it spends: site, pages and price. */
export async function quoteWebsiteAudit(
  input: WebsiteAuditStartInput,
  ctx: EstimateContext,
) {
  const { url, host } = resolveSite(input.url, ctx.project);
  const [tier, hosted] = await Promise.all([
    AuditService.resolveAuditLimitTier(ctx.billing),
    isHostedServerAuthMode(),
  ]);
  const requestedPages = input.maxPages ?? WEBSITE_AUDIT_DEFAULT_PAGES;
  const maxPages = Math.max(
    MIN_AUDIT_PAGES,
    Math.min(requestedPages, AUDIT_LIMITS[tier].maxPagesPerAudit),
  );
  const labsMarket = resolveLabsMarket({}, ctx.project);
  const researchMarket = resolveMarket({}, ctx.project);
  const seeds = input.seedKeywords ?? [];
  const ai = await quoteAiVisibility({
    include: input.includeAiVisibility,
    host,
    projectId: input.projectId,
    project: ctx.project,
    seeds,
    hosted,
  });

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
      label: `Backlink profile: top ${TOP_REFERRING_DOMAINS} referring domains, link texts of ${ANCHOR_SAMPLE_DOMAINS} linking domains, ${COMPETITOR_BACKLINKS} competitors compared`,
      usd:
        dataforseoPricing.backlinks.referringDomains({
          target: host,
          limit: TOP_REFERRING_DOMAINS,
        }) +
        dataforseoPricing.backlinks.rows({
          target: host,
          limit: ANCHOR_SAMPLE_DOMAINS,
        }) +
        COMPETITOR_BACKLINKS *
          dataforseoPricing.backlinks.summary({ target: host }),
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
      label: "AI Overview citations",
      usd: dataforseoPricing.domain.rankedKeywords({
        target: host,
        ...labsMarket,
        limit: AI_OVERVIEW_KEYWORDS,
      }),
    },
    {
      label: "Search competitors",
      usd: dataforseoPricing.labs.serpCompetitors({
        keywords: [host],
        ...labsMarket,
        limit: COMPETITORS_FETCHED,
      }),
    },
    {
      label: `Competitor rankings (up to ${COMPETITOR_RANKINGS} domains)`,
      usd:
        COMPETITOR_RANKINGS *
        dataforseoPricing.domain.rankOverview({ target: host, ...labsMarket }),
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
  // The AI part counts its own credits: its answers are ceiled one by one.
  const nonAiUsd = parts.reduce((sum, part) => sum + part.usd, 0);
  parts.push(...ai.parts);
  // The cap covers the fixed parts only: model calls are billed as used.
  const providerUsd = parts.reduce(
    (sum, part) => (part.billedAsUsed ? sum : sum + part.usd),
    0,
  );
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
    "Also checks HTTPS, the certificate (public Certificate Transparency logs) and, on WordPress sites, the public version and plugin information. Free.",
    ...ai.notes,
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
    aiPlan: ai.plan,
    hosted,
    estimate: {
      providerUsd,
      credits: hosted
        ? creditsForProviderUsd(nonAiUsd) + ai.aiCredits + renderingCredits
        : null,
      parts,
      notes,
    } satisfies WebsiteAuditEstimate,
  };
}
