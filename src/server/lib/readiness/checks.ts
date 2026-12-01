/**
 * The eight AI-readiness checks for one page. Pure: everything comes in via
 * `ReadinessCheckInput`, so the audit job owns all fetching.
 *
 * A check row's `detail` is null on pass, comma-joined reason keys on fail,
 * and a single reason key (or null) on na. Fix text is looked up by
 * `${check}:${reason}` in READINESS_FIX_TEXT.
 */
import robotsParser from "robots-parser";
import { AI_CRAWL_CHECK_BOTS } from "@/shared/ai-bots";
import type { PageAnalysis } from "@/server/lib/audit/types";
import type { JsonLdNode } from "@/server/lib/schema-org/extract";
import type { PageSignals } from "@/server/lib/readiness/pageSignals";
import {
  READING_AGE_LANGUAGES,
  RECOMMENDED_READING_AGE,
  readingAge,
} from "@/server/lib/readiness/readingAge";
import {
  READINESS_CHECKS,
  type ReadinessCheck,
  type ReadinessCheckRow,
} from "@/types/schemas/readiness";

type ReadinessCheckInput = {
  /** Final URL after redirects. */
  url: string;
  analysis: PageAnalysis;
  signals: PageSignals;
  jsonLd: JsonLdNode[];
  robotsTxt: string | null;
  xRobotsTag: string | null;
  languageCode: string;
};

const ABOUT_SEGMENTS = new Set([
  "about",
  "about-us",
  "company",
  "who-we-are",
  "o-nas",
  "o-firmie",
  "kontakt-o-nas",
]);
const QUESTION_HEADING =
  /^(what|why|how|when|where|who|which|can|do|does|is|are|should|will|co|jak|dlaczego|kiedy|gdzie|kto|czy|ile|który|która|które|jaki|jaka|jakie)(\s|$)/iu;
const ABOUT_CONTACT_LINK = /about|contact|kontakt|o-nas|o nas/i;
const ORGANIZATION_TYPES = new Set([
  "Organization",
  "Corporation",
  "LocalBusiness",
  "OnlineStore",
  "OnlineBusiness",
]);
const MAX_INTRO_WORDS = 60;
const MIN_EXTERNAL_LINKS = 2;
const MIN_AUTHORITY_SIGNALS = 3;

export function isHome(url: URL): boolean {
  return /^\/?(index\.(html?|php))?$/i.test(url.pathname);
}

function isAbout(url: URL): boolean {
  const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
  return ABOUT_SEGMENTS.has(last.toLowerCase().replace(/\.html?$/, ""));
}

export function isQuestionHeading(text: string): boolean {
  return text.endsWith("?") || QUESTION_HEADING.test(text);
}

function hasType(nodes: JsonLdNode[], type: string): JsonLdNode | undefined {
  return nodes.find((node) => node.types.includes(type));
}

function nonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function toArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value == null ? [] : [value];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function row(
  check: ReadinessCheck,
  outcome: ReadinessCheckRow["outcome"],
  detail: string | null,
): ReadinessCheckRow {
  return { check, outcome, detail };
}

function failWith(check: ReadinessCheck, reasons: string[]): ReadinessCheckRow {
  return reasons.length === 0
    ? row(check, "pass", null)
    : row(check, "fail", reasons.join(","));
}

function checkHowTo({ jsonLd, signals }: ReadinessCheckInput) {
  const node = hasType(jsonLd, "HowTo");
  if (!signals.howToList && !node) return row("howto", "na", null);
  if (!node) return row("howto", "fail", "missing");
  return toArray(node.data.step).length > 0
    ? row("howto", "pass", null)
    : row("howto", "fail", "invalid");
}

function checkFaq({ jsonLd, signals }: ReadinessCheckInput) {
  const questionHeadings = signals.headings.filter((h) =>
    isQuestionHeading(h.text),
  );
  const node = hasType(jsonLd, "FAQPage");
  if (questionHeadings.length < 2 && !node) return row("faq", "na", null);
  if (!node) return row("faq", "fail", "missing");
  const hasAnsweredQuestion = toArray(node.data.mainEntity).some(
    (entity) =>
      isRecord(entity) &&
      toArray(entity["@type"]).includes("Question") &&
      entity.acceptedAnswer != null,
  );
  return hasAnsweredQuestion
    ? row("faq", "pass", null)
    : row("faq", "fail", "invalid");
}

function checkBreadcrumb({ jsonLd, url }: ReadinessCheckInput) {
  if (isHome(new URL(url))) return row("breadcrumb", "na", null);
  const node = hasType(jsonLd, "BreadcrumbList");
  if (!node) return row("breadcrumb", "fail", "missing");
  return Array.isArray(node.data.itemListElement) &&
    node.data.itemListElement.length > 0
    ? row("breadcrumb", "pass", null)
    : row("breadcrumb", "fail", "invalid");
}

export function isOrganizationType(type: string): boolean {
  return (
    ORGANIZATION_TYPES.has(type) ||
    type.endsWith("Organization") ||
    type.endsWith("Business")
  );
}

function checkOrganization({ jsonLd, url }: ReadinessCheckInput) {
  const parsed = new URL(url);
  if (!isHome(parsed) && !isAbout(parsed)) {
    return row("organization", "na", null);
  }
  const nodes = jsonLd.filter((node) => node.types.some(isOrganizationType));
  if (nodes.length === 0) return row("organization", "fail", "missing");
  return nodes.some((node) => nonEmptyString(node.data.name))
    ? row("organization", "pass", null)
    : row("organization", "fail", "invalid");
}

function checkStructure({ analysis, signals }: ReadinessCheckInput) {
  const reasons: string[] = [];
  if (analysis.h1s.length === 0) reasons.push("h1_missing");
  if (analysis.h1s.length > 1) reasons.push("h1_multiple");
  const order = analysis.headingOrder;
  if (order.some((level, i) => i > 0 && level > order[i - 1] + 1)) {
    reasons.push("heading_skip");
  }
  if (signals.listCount + signals.tableCount === 0) {
    reasons.push("no_list_or_table");
  }
  const intro = signals.firstParagraphAfterH1;
  if (intro && intro.split(/\s+/).filter(Boolean).length > MAX_INTRO_WORDS) {
    reasons.push("long_intro");
  }
  return failWith("structure", reasons);
}

function checkCrawl({
  url,
  analysis,
  robotsTxt,
  xRobotsTag,
}: ReadinessCheckInput) {
  const reasons: string[] = [];
  const directives = `${analysis.robotsMeta ?? ""},${xRobotsTag ?? ""}`
    .toLowerCase()
    .split(/[\s,]+/);
  if (directives.includes("noindex") || directives.includes("none")) {
    reasons.push("noindex");
  }
  if (robotsTxt !== null) {
    const robots = robotsParser(`${new URL(url).origin}/robots.txt`, robotsTxt);
    for (const bot of AI_CRAWL_CHECK_BOTS) {
      if (robots.isAllowed(url, bot) === false) reasons.push(`robots:${bot}`);
    }
  }
  return failWith("crawl", reasons);
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function checkAuthority({
  url,
  analysis,
  signals,
  jsonLd,
}: ReadinessCheckInput) {
  const pageHost = bareHost(new URL(url).hostname);
  const externalHosts = new Set<string>();
  let hasAboutOrContactLink = false;
  for (const link of analysis.links) {
    let target: URL;
    try {
      target = new URL(link.targetUrl);
    } catch {
      continue;
    }
    const host = bareHost(target.hostname);
    if (host !== pageHost && !host.endsWith(`.${pageHost}`)) {
      externalHosts.add(host);
    }
    if (
      ABOUT_CONTACT_LINK.test(target.pathname) ||
      ABOUT_CONTACT_LINK.test(link.anchor ?? "")
    ) {
      hasAboutOrContactLink = true;
    }
  }

  const signalsMet = {
    no_author: signals.hasAuthor || jsonLd.some((n) => n.data.author != null),
    no_date:
      signals.hasDate ||
      jsonLd.some(
        (n) => n.data.datePublished != null || n.data.dateModified != null,
      ),
    few_external_links: externalHosts.size >= MIN_EXTERNAL_LINKS,
    no_about_contact: hasAboutOrContactLink,
  };
  const missing = Object.entries(signalsMet)
    .filter(([, met]) => !met)
    .map(([reason]) => reason);
  const total = Object.keys(signalsMet).length;
  return total - missing.length >= MIN_AUTHORITY_SIGNALS
    ? row("authority", "pass", null)
    : row("authority", "fail", missing.join(","));
}

function checkStyle(input: ReadinessCheckInput, age: number | null) {
  if (age === null) {
    const language = primaryLanguage(input);
    const supported = (READING_AGE_LANGUAGES as readonly string[]).includes(
      language,
    );
    return row(
      "style",
      "na",
      supported ? "not_enough_text" : "unsupported_language",
    );
  }
  if (age > RECOMMENDED_READING_AGE.max)
    return row("style", "fail", "too_complex");
  if (age < RECOMMENDED_READING_AGE.min)
    return row("style", "fail", "too_simple");
  return row("style", "pass", null);
}

function primaryLanguage({ signals, languageCode }: ReadinessCheckInput) {
  return (signals.lang ?? languageCode).split(/[-_]/)[0].toLowerCase();
}

export function runReadinessChecks(input: ReadinessCheckInput): {
  checks: ReadinessCheckRow[];
  passed: number;
  applicable: number;
  readingAge: number | null;
  questionRatio: number | null;
} {
  const { signals, analysis } = input;
  const text = signals.paragraphText || analysis.bodyText;
  const age = readingAge(text, primaryLanguage(input));

  const byCheck: Record<ReadinessCheck, ReadinessCheckRow> = {
    howto: checkHowTo(input),
    organization: checkOrganization(input),
    breadcrumb: checkBreadcrumb(input),
    faq: checkFaq(input),
    structure: checkStructure(input),
    crawl: checkCrawl(input),
    authority: checkAuthority(input),
    style: checkStyle(input, age),
  };
  const checks = READINESS_CHECKS.map((check) => byCheck[check]);

  const headings = signals.headings.filter((h) => h.text.length > 0);
  const questionRatio =
    headings.length === 0
      ? null
      : Math.round(
          (100 * headings.filter((h) => isQuestionHeading(h.text)).length) /
            headings.length,
        );

  return {
    checks,
    passed: checks.filter((c) => c.outcome === "pass").length,
    applicable: checks.filter((c) => c.outcome !== "na").length,
    readingAge: age,
    questionRatio,
  };
}

const CRAWL_BOT_FIX_TEXT = Object.fromEntries(
  AI_CRAWL_CHECK_BOTS.map((bot) => [
    `crawl:robots:${bot}`,
    `robots.txt blocks ${bot} from this page. Remove the \`Disallow\` rule that matches this URL under \`User-agent: ${bot}\` (or \`User-agent: *\`) so AI search can read and cite it.`,
  ]),
);

export const READINESS_FIX_TEXT: Record<string, string> = {
  "howto:missing":
    'This page has step-by-step content but no HowTo markup. Add HowTo JSON-LD (a `<script type="application/ld+json">` block with @type HowTo, a name and a `step` list of HowToStep items) to this page.',
  "howto:invalid":
    "The HowTo JSON-LD has no steps. Add a non-empty `step` array of HowToStep items, each with `name` and `text`.",
  "faq:missing":
    'This page answers several questions but has no FAQPage markup. Add FAQPage JSON-LD (a `<script type="application/ld+json">` block) with one Question per question heading and its text in `acceptedAnswer`.',
  "faq:invalid":
    "The FAQPage JSON-LD has no usable questions. Give `mainEntity` at least one Question that includes an `acceptedAnswer` with an Answer `text`.",
  "breadcrumb:missing":
    'Add BreadcrumbList JSON-LD (a `<script type="application/ld+json">` block) listing each level from the home page down to this page as ListItem entries with `position`, `name` and `item`.',
  "breadcrumb:invalid":
    "The BreadcrumbList JSON-LD has no items. Add a non-empty `itemListElement` array of ListItem entries with `position`, `name` and `item`.",
  "organization:missing":
    'Add Organization JSON-LD (a `<script type="application/ld+json">` block with @type Organization, name, url, logo and sameAs links) to this page.',
  "organization:invalid":
    "The Organization JSON-LD has no name. Set a non-empty `name` with your organization's real name.",
  "structure:h1_missing":
    "Add exactly one `<h1>` that states what the page is about.",
  "structure:h1_multiple":
    "Use a single `<h1>` per page. Change the extra `<h1>` elements to `<h2>` or lower.",
  "structure:heading_skip":
    "Headings skip a level (for example `<h2>` straight to `<h4>`). Nest them in order so each heading is at most one level deeper than the previous one.",
  "structure:no_list_or_table":
    "Add at least one `<ul>`, `<ol>` or `<table>` in the main content. Lists and tables are easy for AI answers to extract and quote.",
  "structure:long_intro":
    "The first paragraph after the `<h1>` is longer than 60 words. Open with a short 1-2 sentence answer or summary, then expand below it.",
  "crawl:noindex":
    "This page tells crawlers not to index it. Remove `noindex` (or `none`) from the robots meta tag and the `X-Robots-Tag` header.",
  ...CRAWL_BOT_FIX_TEXT,
  "authority:no_author":
    'Show who wrote the page: add a visible byline (a `rel="author"` link or a `<meta name="author">` tag) and `author` in your Article JSON-LD.',
  "authority:no_date":
    'Add a publish or update date: a `<time datetime="...">` element plus `datePublished` / `dateModified` in your JSON-LD.',
  "authority:few_external_links":
    "Link to at least two reputable outside sources (different domains) that back up your claims.",
  "authority:no_about_contact":
    "Link to your About or Contact page from this page (for example in the header or footer) so readers and AI can see who is behind the site.",
  "style:too_complex":
    "The writing is harder to read than the recommended reading age of 15-18. Use shorter sentences and simpler words.",
  "style:too_simple":
    "The writing is simpler than the recommended reading age of 15-18. Add detail, specific terms and fuller explanations for an informed audience.",
};
