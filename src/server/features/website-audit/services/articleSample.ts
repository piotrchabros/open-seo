/**
 * Finds the crawled pages that read as articles, picks the site's most
 * important service and article pages, and runs them through the article
 * checker against a focus keyphrase, so the website audit can say how the
 * site's content scores.
 */
import { chunk, sortBy } from "remeda";
import {
  checkArticle,
  keyphrasesInText,
  type RuleId,
} from "@/shared/article-check";
import { scoreGroup } from "@/shared/article-check/score";
import type { RuleColor } from "@/shared/article-check/types";
import { readPageMarkdown } from "@/server/lib/scrape";
import { CONTENT_MAX_SOURCE_CHARS } from "@/types/schemas/content";
import {
  WEBSITE_AUDIT_CONTENT_SAMPLE,
  type AnalysedPageKind,
  type CheckedContentPage,
} from "@/types/schemas/websiteAuditContent";
import type { listArticleCandidatePages } from "@/server/features/audit/repositories/auditResultsQueries";
import {
  chooseKeyphrase,
  pageKey,
  type RankedKeywordRow,
} from "./pageKeyphrase";

type ArticleCandidatePage = Awaited<
  ReturnType<typeof listArticleCandidatePages>
>[number];

type SampleInput = {
  language: string;
  projectDomain: string | null;
  ranked: Map<string, RankedKeywordRow>;
};

/**
 * Rules the fetched Markdown cannot judge: htmlToMarkdown keeps only the text
 * of links and images, and a live page has no keyphrase history.
 */
export const EXCLUDED_ARTICLE_RULES: RuleId[] = [
  "image_alt",
  "image_alt_keyphrase",
  "internal_links",
  "outbound_links",
  "links_per_paragraph",
  "previously_used_keyphrase",
];

const ARTICLE_SECTION =
  "blog|news|articles?|posts?|poradnik|porady|artykul\\w*|aktualnosci|wpis\\w*|baza-wiedzy|guides?|knowledge";
// A section that usually holds articles, with something after it (not the
// listing page itself), or a dated path like /2024/05/.
const ARTICLE_PATH = new RegExp(
  `\\/(${ARTICLE_SECTION})\\/[^/]+|\\/\\d{4}\\/\\d{2}\\/`,
  "i",
);
// The listing page of an article section.
const ARTICLE_SECTION_ROOT = new RegExp(`^\\/(${ARTICLE_SECTION})\\/?$`, "i");
// Contact, legal, account, cart, taxonomy, search and pagination pages.
const UTILITY_PATH =
  /\/(kontakt|contact|polityka[\w-]*|privacy[\w-]*|cookies?[\w-]*|regulamin|terms[\w-]*|rodo|login|logowanie|rejestracja|register|koszyk|cart|checkout|zamowienie|moje-konto|my-account|account|tags?|category|kategoria|author|autor|search|szukaj)(\/|$)|\/(page|strona)\/\d+/i;
const SERVICE_PATH =
  /\/(uslugi|usluga|oferta|services?|solutions?|rozwiazania|produkty?|products?|offer|what-we-do|co-robimy)(\/|$)/i;
const LONG_FORM_WORDS = 600;
const LONG_FORM_H2S = 2;
const MIN_ANALYSIS_WORDS = 150;
const MAX_SERVICE_PAGES = 7;
const MAX_ARTICLE_PAGES = 8;
// Pages fetched at once, so a read never opens many connections to the site.
const FETCH_CHUNK = 5;
const MARKDOWN_H1 = /^# (.+)$/m;

function pathnameOf(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/** OK, indexable, non-root pages in an article section or long enough to read as one. */
export function classifyArticlePages(
  pages: ArticleCandidatePage[],
): ArticleCandidatePage[] {
  return pages.filter((page) => {
    const path = pathnameOf(page.url);
    if (!path || path === "/") return false;
    if (page.statusCode === null || page.statusCode < 200) return false;
    if (page.statusCode >= 300 || !page.isIndexable) return false;
    return (
      ARTICLE_PATH.test(path) ||
      (page.wordCount >= LONG_FORM_WORDS && page.h2Count >= LONG_FORM_H2S)
    );
  });
}

function slugOf(url: string) {
  return pathnameOf(url)?.split("/").filter(Boolean).at(-1) ?? null;
}

function kindOf(
  page: ArticleCandidatePage,
  path: string,
  articleUrls: ReadonlySet<string>,
): AnalysedPageKind {
  if (articleUrls.has(page.url)) return "article";
  if (path === "/" || SERVICE_PATH.test(path)) return "service";
  if (page.crawlDepth !== null && page.crawlDepth <= 1) return "service";
  return "page";
}

/**
 * Up to 15 pages for the deep content check: at most 7 service pages and 8
 * articles, then any other content page to fill the rest. Utility pages,
 * article listings and pages under 150 words are left out. The most important
 * first: organic traffic, then crawl depth, then length.
 */
export function pickAnalysisPages(
  pages: ArticleCandidatePage[],
  traffic: Map<string, number>,
): { page: ArticleCandidatePage; kind: AnalysedPageKind }[] {
  const articleUrls = new Set(
    classifyArticlePages(pages).map((page) => page.url),
  );
  const pool = pages.flatMap((page) => {
    const path = pathnameOf(page.url);
    if (!path || page.wordCount < MIN_ANALYSIS_WORDS) return [];
    if (UTILITY_PATH.test(path) || ARTICLE_SECTION_ROOT.test(path)) return [];
    return [{ page, kind: kindOf(page, path, articleUrls) }];
  });
  const ordered = sortBy(
    pool,
    [({ page }) => traffic.get(pageKey(page.url) ?? "") ?? 0, "desc"],
    ({ page }) => page.crawlDepth ?? Number.POSITIVE_INFINITY,
    [({ page }) => page.wordCount, "desc"],
    ({ page }) => page.url,
  );
  const ofKind = (kind: AnalysedPageKind, max: number) =>
    ordered.filter((entry) => entry.kind === kind).slice(0, max);
  const picked = new Set([
    ...ofKind("service", MAX_SERVICE_PAGES),
    ...ofKind("article", MAX_ARTICLE_PAGES),
  ]);
  for (const entry of ordered) {
    if (picked.size >= WEBSITE_AUDIT_CONTENT_SAMPLE) break;
    picked.add(entry);
  }
  return ordered.filter((entry) => picked.has(entry));
}

async function checkPage(
  { page, kind }: ReturnType<typeof pickAnalysisPages>[number],
  input: SampleInput,
) {
  const fetched = await readPageMarkdown(page.url, CONTENT_MAX_SOURCE_CHARS);
  if (!fetched) return null;
  const { language } = input;
  const h1 =
    MARKDOWN_H1.exec(fetched.markdown)?.[1]?.trim() || page.h1Text || null;
  const title = page.title ?? fetched.title;
  const keyphrase = chooseKeyphrase(
    { url: page.url, h1, title, language },
    input.ranked,
  );
  const check = checkArticle({
    markdown: fetched.markdown,
    title: title ?? "",
    metaDescription: page.metaDescription ?? fetched.metaDescription,
    slug: slugOf(page.url),
    keyphrase: keyphrase?.text ?? null,
    synonyms: [],
    language,
    projectDomain: input.projectDomain,
    usedKeyphrases: null,
  });
  // A keyphrase taken from the title is trivially in the title.
  const notApplicable = (id: RuleId) =>
    EXCLUDED_ARTICLE_RULES.includes(id) ||
    (id === "keyphrase_title" && keyphrase?.source === "title");
  const judged = (rules: typeof check.seo.rules) =>
    rules.map((rule) =>
      notApplicable(rule.id) ? { ...rule, color: "na" as const } : rule,
    );
  const seo = judged(check.seo.rules);
  const readability = judged(check.readability.rules);
  const colorOf = (id: RuleId): RuleColor =>
    seo.find((rule) => rule.id === id)?.color ?? "na";
  const failing = [...seo, ...readability].filter(
    (rule) => rule.color === "red" || rule.color === "orange",
  );
  const checked: CheckedContentPage = {
    url: page.url,
    title,
    kind,
    words: check.stats.words,
    seo: scoreGroup(seo),
    readability: scoreGroup(readability),
    keyphrase: keyphrase && {
      ...keyphrase,
      count: check.stats.keyphraseCount,
      density: check.stats.density,
      densityColor: colorOf("keyphrase_density"),
      inTitle: colorOf("keyphrase_title"),
      // A keyphrase taken from the H1 is trivially in the H1.
      inH1:
        keyphrase.source === "h1" || !h1
          ? null
          : keyphrasesInText(h1, [keyphrase.text], language, 1).length > 0,
      inIntroduction: colorOf("keyphrase_introduction"),
      inSubheadings: colorOf("keyphrase_subheadings"),
      inMetaDescription: colorOf("keyphrase_meta_description"),
      inSlug: colorOf("keyphrase_slug"),
    },
    failing: failing.map(({ id, color, value }) => ({ id, color, value })),
  };
  return { checked, failing };
}

/**
 * Fetches the picked pages five at a time and checks each against its focus
 * keyphrase; pages that fail to load are left out. `targets` holds each
 * failing rule's goal once, so the rows need not repeat it.
 */
export async function checkContentSample(
  picked: ReturnType<typeof pickAnalysisPages>,
  input: SampleInput,
): Promise<{
  checked: CheckedContentPage[];
  targets: Map<RuleId, string | null>;
}> {
  const checked: CheckedContentPage[] = [];
  const targets = new Map<RuleId, string | null>();
  for (const batch of chunk(picked, FETCH_CHUNK)) {
    const results = await Promise.all(
      batch.map((entry) => checkPage(entry, input)),
    );
    for (const result of results) {
      if (!result) continue;
      checked.push(result.checked);
      for (const rule of result.failing) {
        if (!targets.has(rule.id)) targets.set(rule.id, rule.target);
      }
    }
  }
  return { checked, targets };
}
