import { z } from "zod";
import type { ReadinessCheck } from "@/types/schemas/readiness";
import type { RuleId } from "@/shared/article-check/types";
import type {
  CheckedContentPage,
  ContentStructureCounts,
} from "@/types/schemas/websiteAuditContent";
import type { WebsiteSecurity } from "@/types/schemas/websiteAuditSecurity";
import type { WebsiteAuditAiStart } from "@/types/schemas/websiteAuditVisibility";
import type {
  BacklinkCounts,
  WebsiteAuditBacklinks,
} from "./websiteAuditBacklinks";

// Shared vocabulary for the website audit: the start tool's input and the
// result shapes of its estimate, start and digest reads. Result shapes are
// plain types: the services build them from their own queries, so there is no
// trust boundary to validate.

export const WEBSITE_AUDIT_PARTS = [
  "summary",
  "details",
  "visibility",
  "pages",
  "architecture",
  "findings",
] as const;

export type RankBuckets = {
  top3: number | null;
  top10: number | null;
  top50: number | null;
};

export type ContentRating = "good" | "average" | "poor";

/** Real-user Core Web Vitals (75th percentile) from the Chrome UX Report. */
export type CruxMetrics = {
  status: "ok" | "no_data" | "error";
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
};

/** Pages crawled when the caller does not say; clamped to the plan's limit (free: 50). */
export const WEBSITE_AUDIT_DEFAULT_PAGES = 100;
/** URLs the AI readiness check runs on. */
const WEBSITE_AUDIT_MAX_PAGE_URLS = 10;
/** Seed keywords researched for keyword opportunities. */
const WEBSITE_AUDIT_MAX_SEEDS = 3;
/** Competitor domains saved to the project for AI answer matching. */
const WEBSITE_AUDIT_MAX_COMPETITORS = 3;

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
      `Up to ${WEBSITE_AUDIT_MAX_COMPETITORS} competitor domains. Saved to the project's competitors when it has none, so AI answers are checked for them; else the top search competitors are used.`,
    ),
  includeAiVisibility: z
    .boolean()
    .default(true)
    .describe(
      "Generate up to 10 buyer prompts for the site and check them once in ChatGPT, Google AI Overviews and Google AI Mode, then run a brand analysis. Saved as a paused AI visibility tracker (no weekly checks). Defaults to true; set false to skip.",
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
  parts: { label: string; usd: number; billedAsUsed?: true }[];
  notes: string[];
};

export type WebsiteAuditStartResult = {
  websiteAuditId: string;
  url: string;
  siteAuditId: string;
  readinessAuditId: string | null;
  maxPages: number;
  visibility: {
    overview:
      | ({
          organicTraffic: number | null;
          organicKeywords: number | null;
        } & RankBuckets)
      | null;
    aiOverview: {
      citedKeywords: number | null;
      /** At most 10. */
      keywords: {
        keyword: string;
        searchVolume: number | null;
        url: string | null;
      }[];
    } | null;
    backlinks: WebsiteAuditBacklinks | null;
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
      | ({
          domain: string;
          avgPosition: number | null;
          sharedKeywords: number | null;
          organicKeywords: number | null;
          /** Null beyond the first 3 competitors. */
          backlinks: BacklinkCounts | null;
          // Rank buckets are null beyond the first 5 competitors.
        } & RankBuckets)[]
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
    aiVisibility: WebsiteAuditAiStart | null;
  };
  security: WebsiteSecurity | null;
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
  websiteAuditId: string | null;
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
    count: number;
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
    /** At most 15 service and article pages. */
    checked: CheckedContentPage[];
    /** `target` is the rule's goal, given once instead of on every page. */
    commonIssues: { id: RuleId; pages: number; target: string | null }[];
    excludedRules: RuleId[];
    rating: { rated: number; good: number; average: number; poor: number };
    structure: ContentStructureCounts;
  } | null;
  security: WebsiteSecurity | null;
  errors: { section: string; message: string }[];
};

/** Second part of the digest: per-page and per-item detail. */
type CwvFailing = "lcp" | "fcp" | "tbt" | "cls" | "si";

export type WebsiteAuditDetails = {
  siteAuditId: string;
  readinessAuditId: string | null;
  url: string;
  state: "running" | "ready";
  progress: string | null;
  coreWebVitals: {
    pagesTested: number;
    fieldDataConfigured: boolean;
    thresholds: {
      lcpMs: 2500;
      fcpMs: 1800;
      tbtMs: 200;
      cls: 0.1;
      speedIndexMs: 3400;
      performanceScore: 90;
    };
    origin: { mobile: CruxMetrics; desktop: CruxMetrics } | null;
    /** At most 20. */
    pages: {
      url: string;
      strategy: "mobile" | "desktop";
      performanceScore: number | null;
      fcpMs: number | null;
      lcpMs: number | null;
      tbtMs: number | null;
      cls: number | null;
      speedIndexMs: number | null;
      failing: CwvFailing[];
      field: CruxMetrics | null;
    }[];
    /**
     * Checks that produced no result after one retry. `page_error`: the page
     * answered with an error page (often a 5xx) or did not answer.
     */
    failedRuns: {
      url: string;
      strategy: "mobile" | "desktop";
      reason: "page_error" | "timeout" | "other";
      message: string;
    }[];
  } | null;
  images: {
    pagesChecked: number;
    imagesWithSavings: number;
    /** Kilobytes (1 KB = 1024 bytes), rounded. */
    totalSavingsKb: number;
    /** At most 15. */
    items: {
      url: string;
      pageUrl: string;
      sizeKb: number | null;
      savingsKb: number;
      check:
        | "uses-optimized-images"
        | "modern-image-formats"
        | "uses-responsive-images"
        | "offscreen-images"
        | "image-delivery-insight";
      fix: string;
      /** A thumbnail for the report, as `images/<name>`; null without one. */
      image: string | null;
    }[];
  } | null;
  contentPages: {
    rated: number;
    good: number;
    average: number;
    poor: number;
    /** At most 40: poor, average, good; fewest words first. */
    items: {
      url: string;
      words: number;
      questions: number | null;
      contentLinks: number | null;
      rating: ContentRating;
      /** From the failing content rule. */
      fix: string | null;
    }[];
  } | null;
  /** Element labels are node label, else snippet, cut to 120 characters. */
  accessibility: {
    pagesChecked: number;
    contrast: {
      count: number;
      /** At most 15. */
      items: {
        pageUrl: string;
        element: string;
        ratio: number | null;
        required: number | null;
        selector: string | null;
        fix: string;
        /** The element cropped from the page screenshot, as `images/<name>`. */
        image: string | null;
      }[];
    };
    imagesWithoutAlt: {
      count: number;
      /** Pages with at least one such image. */
      pages: number;
      /** At most 20. */
      items: {
        pageUrl: string;
        src: string;
        fix: string;
        /** A thumbnail for the report, as `images/<name>`. */
        image: string | null;
      }[];
    };
    unnamedControls: {
      count: number;
      /** At most 10. */
      items: {
        pageUrl: string;
        kind: "link" | "button";
        element: string;
        selector: string | null;
        fix: string;
      }[];
    };
  } | null;
  /** At most 3 pages per type of the summary's issues. */
  issueExamples: {
    type: string;
    examplePages: { pageUrl: string; detail: string | null }[];
  }[];
};

type FindingArea =
  | "Techniczne SEO"
  | "Meta dane"
  | "Linkowanie"
  | "Profil linków"
  | "Indeksacja"
  | "Wydajność"
  | "Treść"
  | "Dostępność"
  | "Bezpieczeństwo"
  | "Widoczność w AI";

/**
 * The report's findings (section 1.2), counted on the server: the rows in
 * order, the counts per severity and the summary line built from them.
 */
export type WebsiteAuditFindings = {
  websiteAuditId: string | null;
  siteAuditId: string;
  state: "running" | "ready";
  progress: string | null;
  counts: { critical: number; high: number; medium: number; low: number };
  /** "Znalezione błędy: 0 krytycznych, 5 wysokich, …", for the report as is. */
  line: string;
  rows: {
    severity: "critical" | "high" | "medium" | "low";
    /** The severity in the report's words. */
    label: "krytyczny" | "wysoki" | "średni" | "niski";
    area: FindingArea;
    problem: string;
    count: number;
    /** The count with its unit, in the report's words. */
    occurrences: string;
  }[];
  /** The most severe finding per area; an area with no finding is absent. */
  areas: Partial<Record<FindingArea, "critical" | "high" | "medium" | "low">>;
};
