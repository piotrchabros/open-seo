/**
 * Finds the crawled pages that read as articles and runs a sample of them
 * through the article checker, so the website audit can say how the site's
 * content scores without a keyphrase.
 */
import { checkArticle, type RuleId } from "@/shared/article-check";
import { scoreGroup } from "@/shared/article-check/score";
import type { RuleColor, ScoreColor } from "@/shared/article-check/types";
import { readPageMarkdown } from "@/server/lib/scrape";
import { CONTENT_MAX_SOURCE_CHARS } from "@/types/schemas/content";
import type { listArticleCandidatePages } from "@/server/features/audit/repositories/auditResultsQueries";

type ArticleCandidatePage = Awaited<
  ReturnType<typeof listArticleCandidatePages>
>[number];

type CheckedArticle = {
  url: string;
  title: string | null;
  words: number;
  seo: ScoreColor;
  readability: ScoreColor;
  failing: { id: RuleId; color: RuleColor; hint: string }[];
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

// A section that usually holds articles, with something after it (not the
// listing page itself), or a dated path like /2024/05/.
const ARTICLE_PATH =
  /\/(blog|news|articles?|posts?|poradnik|porady|artykul\w*|aktualnosci|wpis\w*|baza-wiedzy|guides?|knowledge)\/[^/]+|\/\d{4}\/\d{2}\//i;
const LONG_FORM_WORDS = 600;
const LONG_FORM_H2S = 2;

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

/** Fetches each page and checks it with no keyphrase; pages that fail to load are left out. */
export async function checkArticleSample(
  pages: ArticleCandidatePage[],
  language: string,
  projectDomain: string | null,
): Promise<CheckedArticle[]> {
  const results = await Promise.all(
    pages.map(async (page): Promise<CheckedArticle | null> => {
      const fetched = await readPageMarkdown(
        page.url,
        CONTENT_MAX_SOURCE_CHARS,
      );
      if (!fetched) return null;
      const check = checkArticle({
        markdown: fetched.markdown,
        title: page.title ?? fetched.title ?? "",
        metaDescription: page.metaDescription ?? fetched.metaDescription,
        slug: slugOf(page.url),
        keyphrase: null,
        synonyms: [],
        language,
        projectDomain,
        usedKeyphrases: null,
      });
      const judged = (rules: typeof check.seo.rules) =>
        rules.map((rule) =>
          EXCLUDED_ARTICLE_RULES.includes(rule.id)
            ? { ...rule, color: "na" as const }
            : rule,
        );
      const seo = judged(check.seo.rules);
      const readability = judged(check.readability.rules);
      return {
        url: page.url,
        title: page.title ?? fetched.title,
        words: check.stats.words,
        seo: scoreGroup(seo),
        readability: scoreGroup(readability),
        failing: [...seo, ...readability]
          .filter((rule) => rule.color === "red" || rule.color === "orange")
          .map(({ id, color, hint }) => ({ id, color, hint })),
      };
    }),
  );
  return results.filter((result) => result !== null);
}
