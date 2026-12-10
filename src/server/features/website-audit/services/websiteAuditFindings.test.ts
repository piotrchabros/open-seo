import { describe, expect, it } from "vitest";
import type {
  WebsiteAuditDetails,
  WebsiteAuditDigest,
} from "@/types/schemas/websiteAudit";
import type { WebsiteAuditVisibility } from "@/types/schemas/websiteAuditVisibility";
import { buildFindings } from "./websiteAuditFindings";

const structure = {
  pages: 66,
  missingH1: 6,
  multipleH1: 41,
  headingSkips: 59,
  noSubheadings: 39,
  withQuestions: 12,
  faqSections: 1,
  faqSchemas: 0,
  faqWithoutSchema: 1,
};

const digest: WebsiteAuditDigest = {
  websiteAuditId: "wa-1",
  siteAuditId: "sa-1",
  readinessAuditId: null,
  url: "https://example.com/",
  state: "ready",
  progress: null,
  crawl: null,
  issues: [
    {
      type: "images-missing-alt",
      label: "Images missing alt text",
      severity: "warning",
      count: 6,
      howToFix: "",
    },
    {
      type: "heading-order-skip",
      label: "Heading levels skip",
      severity: "info",
      count: 61,
      howToFix: "",
    },
    {
      type: "crawl-page-limit",
      label: "Crawl stopped early: page limit",
      severity: "warning",
      count: 1,
      howToFix: "",
    },
  ],
  performance: null,
  aiReadiness: null,
  content: {
    articlesDetected: 0,
    sections: [],
    avgArticleWords: null,
    checked: [],
    commonIssues: [],
    excludedRules: [],
    rating: { rated: 66, good: 6, average: 12, poor: 48 },
    structure,
  },
  security: null,
  errors: [],
};

const page = (
  url: string,
  strategy: "mobile" | "desktop",
  performanceScore: number,
) => ({
  url,
  strategy,
  performanceScore,
  fcpMs: null,
  lcpMs: null,
  tbtMs: null,
  cls: null,
  speedIndexMs: null,
  failing: [],
  field: null,
});

const details: WebsiteAuditDetails = {
  siteAuditId: "sa-1",
  readinessAuditId: null,
  url: "https://example.com/",
  state: "ready",
  progress: null,
  coreWebVitals: {
    pagesTested: 2,
    fieldDataConfigured: false,
    thresholds: {
      lcpMs: 2500,
      fcpMs: 1800,
      tbtMs: 200,
      cls: 0.1,
      speedIndexMs: 3400,
      performanceScore: 90,
    },
    origin: null,
    pages: [
      page("https://example.com/", "mobile", 41),
      page("https://example.com/", "desktop", 67),
      page("https://example.com/a", "mobile", 40),
    ],
    failedRuns: [
      {
        url: "https://example.com/b",
        strategy: "mobile",
        reason: "page_error",
        message: "CHROME_INTERSTITIAL_ERROR",
      },
    ],
  },
  images: null,
  contentPages: null,
  accessibility: {
    pagesChecked: 0,
    contrast: { count: 0, items: [] },
    imagesWithoutAlt: { count: 66, pages: 6, items: [] },
    unnamedControls: { count: 0, items: [] },
  },
  issueExamples: [],
};

const counts = (referringDomains: number) => ({
  backlinks: null,
  referringDomains,
  rank: null,
});
const competitor = (domain: string, referringDomains: number | null) => ({
  domain,
  avgPosition: null,
  sharedKeywords: null,
  organicKeywords: null,
  top3: null,
  top10: null,
  top50: null,
  backlinks: referringDomains === null ? null : counts(referringDomains),
});

describe("buildFindings", () => {
  it("lists each problem once, with one number, and counts the rows it shows", () => {
    const findings = buildFindings({
      digest,
      details,
      visibility: null,
      architecture: null,
    });

    expect(
      findings.rows.map(({ label, problem, occurrences }) => [
        label,
        problem,
        occurrences,
      ]),
    ).toEqual([
      ["wysoki", "Treść oceniona jako słaba", "48 stron"],
      ["wysoki", "Wynik wydajności na telefonie poniżej 50", "2 adresy URL"],
      [
        "wysoki",
        "Strona zwróciła błąd podczas testu Lighthouse",
        "1 test (1 strona)",
      ],
      [
        "średni",
        "Obrazy bez tekstu alternatywnego",
        "66 obrazów na 6 stronach",
      ],
      ["średni", "Treść oceniona jako przeciętna", "12 stron"],
      ["niski", "Pomijanie poziomów nagłówków", "59 stron"],
      ["niski", "Wynik wydajności na komputerze 50–89", "1 adres URL"],
    ]);
    expect(findings.counts).toEqual({
      critical: 0,
      high: 3,
      medium: 2,
      low: 2,
    });
    expect(findings.line).toBe(
      "Znalezione błędy: 0 krytycznych, 3 wysokie, 2 średnie, 2 niskie.",
    );
    expect(findings.areas["Wydajność"]).toBe("high");
  });

  it("compares the backlink profile with the competitors and the year before", () => {
    const visibility: WebsiteAuditVisibility = {
      websiteAuditId: "wa",
      state: "ready",
      progress: null,
      organic: {
        overview: null,
        aiOverview: null,
        rankedKeywords: null,
        opportunities: null,
        backlinks: {
          ...counts(20),
          referringPages: null,
          brokenBacklinks: 3,
          spamScore: 5,
          year: {
            referringDomainsYearAgo: 26,
            newReferringDomains: 4,
            lostReferringDomains: 10,
          },
          topReferringDomains: [],
          anchorSample: null,
        },
        competitors: [
          competitor("a.pl", 100),
          competitor("b.pl", 60),
          competitor("c.pl", null),
        ],
      },
      aiVisibility: null,
      aiVisibilityNote: null,
      promptIntelligence: null,
      promptIntelligenceNote: null,
      brandAnalysis: null,
      brandAnalysisNote: null,
    };

    const findings = buildFindings({
      digest: { ...digest, issues: [], content: null, security: null },
      details: { ...details, coreWebVitals: null, accessibility: null },
      visibility,
      architecture: null,
    });

    expect(
      findings.rows.map(({ label, problem, occurrences }) => [
        label,
        problem,
        occurrences,
      ]),
    ).toEqual([
      [
        "średni",
        "Mniej domen odsyłających niż u konkurencji",
        "20 domen wobec średnio 80 u 2 konkurentów",
      ],
      ["niski", "Ubywa domen odsyłających", "6 domen mniej w ciągu roku"],
      ["niski", "Linki z innych stron do nieistniejących adresów", "3 linki"],
    ]);
    expect(findings.areas["Profil linków"]).toBe("medium");
  });
});
