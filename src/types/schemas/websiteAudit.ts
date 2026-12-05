import { z } from "zod";
import type { ReadinessCheck } from "@/types/schemas/readiness";
import type {
  RuleColor,
  RuleId,
  ScoreColor,
} from "@/shared/article-check/types";

// Shared vocabulary for the website audit: the start tool's input and the
// result shapes of its estimate, start and digest reads. Result shapes are
// plain types: the services build them from their own queries, so there is no
// trust boundary to validate.

/** Pages crawled when the caller does not say; clamped to the plan's limit (free: 50). */
export const WEBSITE_AUDIT_DEFAULT_PAGES = 100;
/** URLs the AI readiness check runs on. */
const WEBSITE_AUDIT_MAX_PAGE_URLS = 10;
/** Seed keywords researched for keyword opportunities. */
const WEBSITE_AUDIT_MAX_SEEDS = 3;
/** Competitor domains passed to the AI visibility comparison. */
const WEBSITE_AUDIT_MAX_COMPETITORS = 3;
/** Articles fetched and run through the article checker. */
export const WEBSITE_AUDIT_ARTICLE_SAMPLE = 5;

export const websiteAuditStartInputSchema = z.object({
  url: z
    .string()
    .optional()
    .describe(
      "Site to audit, with scheme (https://example.com). Optional: defaults to the project's website. Any host is accepted, so one project can hold one prospect's site.",
    ),
  maxPages: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      `Pages to crawl. Defaults to ${WEBSITE_AUDIT_DEFAULT_PAGES}, lowered to the plan's page limit (free plan: 50).`,
    ),
  pageUrls: z
    .array(z.string())
    .max(WEBSITE_AUDIT_MAX_PAGE_URLS)
    .optional()
    .describe(
      `Up to ${WEBSITE_AUDIT_MAX_PAGE_URLS} URLs for the AI readiness check (home page, key service, product and article pages). Defaults to the start URL only.`,
    ),
  seedKeywords: z
    .array(z.string())
    .max(WEBSITE_AUDIT_MAX_SEEDS)
    .optional()
    .describe(
      `Up to ${WEBSITE_AUDIT_MAX_SEEDS} seed keywords to research for keyword opportunities. Skipped when empty.`,
    ),
  competitors: z
    .array(z.string())
    .max(WEBSITE_AUDIT_MAX_COMPETITORS)
    .optional()
    .describe(
      `Up to ${WEBSITE_AUDIT_MAX_COMPETITORS} competitor domains to compare in AI visibility. Used only when includeAiVisibility is true.`,
    ),
  // Off by default: the brand lookup is the largest single cost of the audit.
  includeAiVisibility: z
    .boolean()
    .default(false)
    .describe(
      "Also look up the brand's mentions in ChatGPT and Google AI Overviews. Defaults to false because it is the most expensive part of the audit and needs a paid plan; set true only when the user asks for it.",
    ),
  runLighthouse: z
    .boolean()
    .default(true)
    .describe(
      "Run Lighthouse (mobile and desktop) on a sample of pages for Core Web Vitals. Defaults to true; adds a small per-page cost.",
    ),
  renderJavaScript: z
    .boolean()
    .optional()
    .describe(
      "Load pages in a browser while crawling. Use only when the site is a JavaScript app or refuses the plain crawler; costs extra credits per page.",
    ),
  maxCostUsd: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      "Spending cap in USD. Omit it to get a free estimate and start nothing. After the user confirms the price, call again with maxCostUsd set to the estimate's providerUsd; a refusal means the cost rose, so call again without it.",
    ),
});

export type WebsiteAuditStartInput = z.infer<
  typeof websiteAuditStartInputSchema
> & { projectId: string };

export type WebsiteAuditEstimate = {
  providerUsd: number;
  credits: number | null;
  parts: { label: string; usd: number }[];
  notes: string[];
};

export type WebsiteAuditStartResult = {
  url: string;
  siteAuditId: string;
  readinessAuditId: string | null;
  maxPages: number;
  visibility: {
    overview: {
      organicTraffic: number | null;
      organicKeywords: number | null;
    } | null;
    backlinks: {
      backlinks: number | null;
      referringDomains: number | null;
      rank: number | null;
    } | null;
    /** At most 30. */
    rankedKeywords:
      | {
          keyword: string;
          position: number;
          searchVolume: number | null;
          url: string;
          etv: number | null;
        }[]
      | null;
    /** At most 10. */
    competitors:
      | {
          domain: string;
          avgPosition: number | null;
          keywords: number | null;
        }[]
      | null;
    /** At most 15 ideas per seed. */
    opportunities:
      | {
          seed: string;
          ideas: {
            keyword: string;
            searchVolume: number | null;
            difficulty: number | null;
          }[];
        }[]
      | null;
    aiVisibility: {
      totalMentions: number | null;
      perPlatform: unknown[];
      topQueries: unknown[];
      topPages: unknown[];
      shareOfVoice: unknown;
    } | null;
  };
  errors: { section: string; message: string }[];
};

export type CwvSummary = {
  performanceMedian: number | null;
  accessibilityMedian: number | null;
  seoMedian: number | null;
  bestPracticesMedian: number | null;
  lcpMsMedian: number | null;
  clsMedian: number | null;
  inpMsMedian: number | null;
  ttfbMsMedian: number | null;
};

export type WebsiteAuditDigest = {
  siteAuditId: string;
  readinessAuditId: string | null;
  url: string;
  state: "running" | "ready";
  progress: string | null;
  crawl: {
    status: string;
    pagesCrawled: number;
    byStatus: {
      ok: number;
      redirect: number;
      clientError: number;
      serverError: number;
      unreachable: number;
    };
    avgResponseMs: number | null;
    crawlStop: string | null;
    structuredData: { pages: number; of: number };
  } | null;
  issues: {
    type: string;
    label: string;
    severity: string;
    pages: number;
    howToFix: string;
  }[];
  performance: {
    pagesTested: number;
    mobile: CwvSummary | null;
    desktop: CwvSummary | null;
    slowestPages: {
      url: string;
      strategy: "mobile" | "desktop";
      performanceScore: number | null;
      lcpMs: number | null;
    }[];
  } | null;
  aiReadiness: {
    status: string;
    urlCount: number;
    checkedCount: number;
    unreachableCount: number;
    passed: number;
    applicable: number;
    checks: {
      check: ReadinessCheck;
      label: string;
      pass: number;
      fail: number;
      na: number;
    }[];
    /** Deduplicated, at most 12. */
    fixes: {
      check: ReadinessCheck;
      label: string;
      text: string;
      urls: string[];
    }[];
  } | null;
  content: {
    articlesDetected: number;
    /** At most 5. */
    sections: { pathPrefix: string; pages: number }[];
    avgArticleWords: number | null;
    checked: {
      url: string;
      title: string | null;
      words: number;
      seo: ScoreColor;
      readability: ScoreColor;
      failing: { id: RuleId; color: RuleColor; hint: string }[];
    }[];
    commonIssues: { id: RuleId; articles: number }[];
    excludedRules: RuleId[];
  } | null;
};
