/**
 * The website audit's content section: which pages read as articles, a
 * checked sample of the most important service and article pages, the
 * content rating and the content-structure counts of every page.
 */
import { sortBy } from "remeda";
import {
  listArticleCandidatePages,
  listAuditIssues,
} from "@/server/features/audit/repositories/auditResultsQueries";
import type { RuleId } from "@/shared/article-check";
import type { WebsiteAuditDigest } from "@/types/schemas/websiteAudit";
import {
  checkContentSample,
  classifyArticlePages,
  EXCLUDED_ARTICLE_RULES,
  pickAnalysisPages,
} from "./articleSample";
import { rateContentPages } from "./contentRating";
import { buildContentStructure } from "./contentStructure";
import {
  rankedByPage,
  trafficByPage,
  type RankedKeywordRow,
} from "./pageKeyphrase";

const MAX_SECTIONS = 5;
// As many as the content-page read returns.
const HEADING_SKIP_ROWS = 2_000;

function sectionOf(url: string) {
  try {
    const first = new URL(url).pathname.split("/").filter(Boolean)[0];
    return first ? `/${first}/` : "/";
  } catch {
    return "/";
  }
}

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** URLs of the pages where the crawl found a skipped heading level. */
export async function readHeadingSkipUrls(
  siteAuditId: string,
): Promise<Set<string>> {
  const rows = await listAuditIssues(siteAuditId, {
    issueType: "heading-order-skip",
    page: 1,
    pageSize: HEADING_SKIP_ROWS,
  });
  return new Set(
    rows.flatMap((row) => (row.pageUrl === null ? [] : [row.pageUrl])),
  );
}

export async function summarizeContent(
  siteAuditId: string,
  startUrl: string,
  language: string,
  rankedKeywords: RankedKeywordRow[],
): Promise<NonNullable<WebsiteAuditDigest["content"]>> {
  const [candidates, headingSkipUrls] = await Promise.all([
    listArticleCandidatePages(siteAuditId),
    readHeadingSkipUrls(siteAuditId),
  ]);
  const articles = classifyArticlePages(candidates);
  const { rated, good, average, poor } = rateContentPages(candidates);
  const sections = new Map<string, number>();
  for (const article of articles) {
    const section = sectionOf(article.url);
    sections.set(section, (sections.get(section) ?? 0) + 1);
  }
  const { checked, targets } = await checkContentSample(
    pickAnalysisPages(candidates, trafficByPage(rankedKeywords)),
    {
      language,
      projectDomain: hostnameOf(startUrl),
      ranked: rankedByPage(rankedKeywords),
    },
  );

  const issueCounts = new Map<RuleId, number>();
  for (const page of checked) {
    for (const rule of page.failing) {
      issueCounts.set(rule.id, (issueCounts.get(rule.id) ?? 0) + 1);
    }
  }
  return {
    articlesDetected: articles.length,
    sections: sortBy(
      Array.from(sections, ([pathPrefix, pages]) => ({ pathPrefix, pages })),
      [(section) => section.pages, "desc"],
    ).slice(0, MAX_SECTIONS),
    avgArticleWords:
      articles.length > 0
        ? Math.round(
            articles.reduce((sum, article) => sum + article.wordCount, 0) /
              articles.length,
          )
        : null,
    checked,
    commonIssues: sortBy(
      Array.from(issueCounts, ([id, pages]) => ({
        id,
        pages,
        target: targets.get(id) ?? null,
      })),
      [(issue) => issue.pages, "desc"],
    ),
    excludedRules: EXCLUDED_ARTICLE_RULES,
    rating: { rated, good, average, poor },
    structure: buildContentStructure(candidates, headingSkipUrls).counts,
  };
}
