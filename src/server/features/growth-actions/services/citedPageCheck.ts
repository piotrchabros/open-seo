import {
  aiBrandNames,
  matchAiBrand,
} from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import type { CitedPageCheckResult } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import { confirmCitedPage } from "@/server/features/growth-actions/services/citedPageClassification";
import { markdownToText } from "@/server/features/ai-visibility/providers/dataforseoEvidence";
import { MAX_HTML_BYTES } from "@/server/lib/audit/html-response";
import type { PageAnalysis } from "@/server/lib/audit/types";
import { htmlToMarkdown } from "@/server/lib/htmlToMarkdown";
import type { AiBrand } from "@/shared/ai-visibility";

const MAX_HAYSTACK_CHARS = 200_000;
const MIN_WORDS = 50;
// The analyzer stops collecting at these counts (see page-analyzer.ts).
const ANALYZER_LIST_CAP = 1_000;
const textEncoder = new TextEncoder();

const MANUAL_CHECK = "The page may name your brand. Check it by hand.";

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Matches a brand name or domain with a space, "-", "_" or "." between any two
 * letters ("Ac-me", "a c m e"), so a page that splits the name is not read as
 * lacking it.
 */
function looseBrandPattern(brand: AiBrand): RegExp | null {
  const alternatives = aiBrandNames(brand)
    .map((name) =>
      Array.from(name.replace(/[\s\-_.]+/g, ""))
        .map(escapeRegExp)
        .join("[\\s\\-_.]?"),
    )
    .filter((pattern) => pattern.length > 0);
  if (!alternatives.length) return null;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`,
    "iu",
  );
}

/** The page's visible text, metadata, image alts and anchor texts, capped. */
function pageHaystack(html: string, analysis: PageAnalysis) {
  const text = [
    markdownToText(htmlToMarkdown(html)),
    analysis.bodyText,
    analysis.title,
    analysis.metaDescription,
    analysis.ogTitle,
    analysis.ogDescription,
    ...analysis.images.map((image) => image.alt),
    ...analysis.links.map((link) => link.anchor),
  ]
    .filter((part) => part)
    .join("\n");
  return {
    text: text.slice(0, MAX_HAYSTACK_CHARS),
    capped: text.length > MAX_HAYSTACK_CHARS,
  };
}

function externalHostsOf(analysis: PageAnalysis): string[] {
  const hosts = new Set<string>();
  for (const link of analysis.links) {
    if (link.isInternal || !URL.canParse(link.targetUrl)) continue;
    hosts.add(new URL(link.targetUrl).hostname);
  }
  return [...hosts];
}

/**
 * Judges a fetched page: is the project's brand on it, and which competitors
 * are. A page that does not show the brand is "unreadable" whenever the text
 * we saw may be incomplete, because an absent brand is only a claim about a
 * page we read in full.
 */
export function judgeCitedPage(input: {
  html: string;
  analysis: PageAnalysis;
  /** The page as stored; its signals decide a rule class's confirmation. */
  page: { url: string; ruleKey: string | null; classSource: string };
  brands: AiBrand[];
}): CitedPageCheckResult {
  const { html, analysis, page, brands } = input;
  const own = brands.find((brand) => brand.own);
  const externalHosts = externalHostsOf(analysis);
  const confirmed =
    page.classSource === "rule"
      ? confirmCitedPage(page.ruleKey, {
          url: page.url,
          headingOrder: analysis.headingOrder,
          externalHosts,
        })
      : null;
  const result = {
    brandPresent: null,
    error: null,
    confirmed,
    competitors: [],
  } satisfies Omit<CitedPageCheckResult, "status">;
  if (!own) {
    return {
      ...result,
      status: "unreadable",
      error: "The project has no domain to look for.",
    };
  }

  const { text, capped } = pageHaystack(html, analysis);
  const answer = {
    answerMarkdown: null,
    answerText: text,
    citations: externalHosts.map((domain, position) => ({
      url: `https://${domain}/`,
      domain,
      title: null,
      position,
    })),
    collectedAt: null,
    fanOutQueries: [],
  };
  const found = (brand: AiBrand) => {
    const match = matchAiBrand(answer, brand);
    return match.mentioned || match.cited;
  };
  const namedCompetitors = () =>
    brands
      .filter((brand) => !brand.own && found(brand))
      .map(({ domain, name }) => ({ domain, name }));
  // Found is found, also on a page we read only in part.
  if (found(own)) {
    return {
      ...result,
      status: "checked",
      brandPresent: true,
      competitors: namedCompetitors(),
    };
  }

  const truncated =
    textEncoder.encode(html).length >= MAX_HTML_BYTES - 4 ||
    capped ||
    analysis.links.length >= ANALYZER_LIST_CAP ||
    analysis.images.length >= ANALYZER_LIST_CAP;
  if (analysis.javascriptShell || analysis.wordCount < MIN_WORDS) {
    return {
      ...result,
      status: "unreadable",
      error:
        "The page has too little text to check, or builds it with JavaScript.",
    };
  }
  if (truncated) {
    return {
      ...result,
      status: "unreadable",
      error: "The page is too large to read in full.",
    };
  }
  if (html.includes("�") || text.includes("�")) {
    return {
      ...result,
      status: "unreadable",
      error: "The page text could not be decoded reliably.",
    };
  }
  const loose = looseBrandPattern(own);
  if (loose && (loose.test(text) || loose.test(html))) {
    return { ...result, status: "unreadable", error: MANUAL_CHECK };
  }
  return {
    ...result,
    status: "checked",
    brandPresent: false,
    competitors: namedCompetitors(),
  };
}
