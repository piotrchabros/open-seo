import { getDomain } from "tldts";
import { ownedAiDomain } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import { isDirectoryHost, isNonListingHost } from "@/shared/directory-hosts";
import type { CitedPageClass } from "@/types/schemas/growthActions";

type CitedPageRuleKey =
  | "own_domain"
  | "competitor_domain"
  | "known_host"
  | "directory_host"
  | "title"
  | "path_listicle"
  | "path_directory"
  | "page_listicle"
  | "page_directory";

/** Repeated item headings, or distinct external domains, that make a list. */
const MIN_LIST_ITEMS = 5;
/** Titles come from third-party pages, so the text matched is bounded. */
const MAX_TITLE_LENGTH = 300;

// Letter lookarounds instead of \b, which splits words at "ż" or "é". The
// patterns run on text with single spaces and have no nested quantifiers.
const LIST_PATTERNS = [
  // "Top 10 CRMs", but not "top 10% of sites"
  /(?<![\p{L}\p{N}])top[ -]?\d{1,3}(?![\p{L}\p{N}]| ?%)/iu,
  // "Best CRMs", "10 najlepszych", "Die besten", but not "best practices" in
  // any of the languages, nor the German adverb "am besten"
  /(?<![\p{L}\p{N}]|(?<!\p{L})am )(?:best|najlepsz\p{L}{1,3}|beste[nrs]?|mejores|meilleure?s|migliori) (?!practi|pr[aá]cti|prakty|prakti|pratiqu|pratich)/iu,
  // "Ranking programów CRM", "CRM-Ranking 2026", but not "your Google ranking"
  /^ranking(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])ranking (?:(?:of|der|von|de|des|dei|delle|20\d\d)(?![\p{L}\p{N}])|najlep)/iu,
];

function isListTitle(title: string): boolean {
  const text = title
    .slice(0, MAX_TITLE_LENGTH)
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  return LIST_PATTERNS.some((pattern) => pattern.test(text));
}

/** First match wins. A path alone is only a hint until the page confirms it. */
export function classifyCitedPage(input: {
  url: string;
  title: string | null;
  ownDomain: string;
  competitorDomains: string[];
}): { class: CitedPageClass; ruleKey: CitedPageRuleKey | null } {
  if (!URL.canParse(input.url)) return { class: "unknown", ruleKey: null };
  const { hostname, pathname } = new URL(input.url);

  if (ownedAiDomain(hostname, input.ownDomain))
    return { class: "other", ruleKey: "own_domain" };
  if (input.competitorDomains.some((domain) => ownedAiDomain(hostname, domain)))
    return { class: "other", ruleKey: "competitor_domain" };
  if (isNonListingHost(hostname))
    return { class: "other", ruleKey: "known_host" };
  if (isDirectoryHost(hostname))
    return { class: "directory", ruleKey: "directory_host" };
  if (input.title && isListTitle(input.title))
    return { class: "listicle", ruleKey: "title" };

  const segments = pathname.toLowerCase().split("/").filter(Boolean);
  if (isListTitle((segments.at(-1) ?? "").replace(/[-_]+/g, " ")))
    return { class: "unknown", ruleKey: "path_listicle" };
  if (
    segments.some((segment) =>
      ["directory", "category", "companies"].includes(segment),
    )
  )
    return { class: "unknown", ruleKey: "path_directory" };
  return { class: "unknown", ruleKey: null };
}

/** Turns a path hint into a class when the page itself looks like a list. */
export function confirmCitedPage(
  ruleKey: string | null,
  signals: { url: string; headingOrder: number[]; externalHosts: string[] },
): {
  class: "listicle" | "directory";
  ruleKey: "page_listicle" | "page_directory";
} | null {
  const isListicle = ruleKey === "path_listicle" || ruleKey === "page_listicle";
  const isDirectory =
    ruleKey === "path_directory" || ruleKey === "page_directory";
  if (!isListicle && !isDirectory) return null;

  const repeatedHeadings = [2, 3, 4].some(
    (level) =>
      signals.headingOrder.filter((heading) => heading === level).length >=
      MIN_LIST_ITEMS,
  );
  // Other subdomains of the page's own site are not listed companies.
  const ownDomain = getDomain(signals.url);
  const externalDomains = new Set(
    signals.externalHosts
      .filter((host) => !isNonListingHost(host))
      .map((host) => getDomain(host))
      .filter((domain) => domain !== null && domain !== ownDomain),
  );
  if (!repeatedHeadings && externalDomains.size < MIN_LIST_ITEMS) return null;

  return isListicle
    ? { class: "listicle", ruleKey: "page_listicle" }
    : { class: "directory", ruleKey: "page_directory" };
}
