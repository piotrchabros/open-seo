/**
 * Rates every crawled page's content from signals the crawl stored: words,
 * headings phrased as questions, and links to other pages from the body text.
 * One rule, used by the digest's counts and the details' page list.
 */
import { sortBy } from "remeda";
import {
  contentFix,
  type ContentFixReason,
} from "@/shared/website-audit-fixes";
import type {
  ContentRating,
  WebsiteAuditDetails,
} from "@/types/schemas/websiteAudit";

type ContentPages = NonNullable<WebsiteAuditDetails["contentPages"]>;

const POOR_WORDS = 300;
const GOOD_WORDS = 600;
const GOOD_QUESTIONS = 2;
const GOOD_CONTENT_LINKS = 3;
const MAX_ITEMS = 40;
const RATING_ORDER: Record<ContentRating, number> = {
  poor: 0,
  average: 1,
  good: 2,
};

type RatedPage = {
  url: string;
  wordCount: number;
  questionCount: number | null;
  contentLinkCount: number | null;
};

/** Null signals (an audit from before they were stored) never make a page good. */
function rate(page: RatedPage): {
  rating: ContentRating;
  reason: ContentFixReason | null;
} {
  if (page.wordCount < POOR_WORDS) {
    return { rating: "poor", reason: "too_short" };
  }
  if (page.contentLinkCount === 0) {
    return { rating: "poor", reason: "no_content_links" };
  }
  if (page.wordCount < GOOD_WORDS) {
    return { rating: "average", reason: "few_words" };
  }
  if ((page.questionCount ?? 0) < GOOD_QUESTIONS) {
    return { rating: "average", reason: "few_questions" };
  }
  if ((page.contentLinkCount ?? 0) < GOOD_CONTENT_LINKS) {
    return { rating: "average", reason: "few_content_links" };
  }
  return { rating: "good", reason: null };
}

/** Counts over every page; items capped at 40, poor first, fewest words first. */
export function rateContentPages(pages: RatedPage[]): ContentPages {
  const items = pages.map((page) => {
    const { rating, reason } = rate(page);
    return {
      url: page.url,
      words: page.wordCount,
      questions: page.questionCount,
      contentLinks: page.contentLinkCount,
      rating,
      fix: reason ? contentFix(reason) : null,
    };
  });
  const count = (rating: ContentRating) =>
    items.filter((item) => item.rating === rating).length;
  return {
    rated: items.length,
    good: count("good"),
    average: count("average"),
    poor: count("poor"),
    items: sortBy(
      items,
      (item) => RATING_ORDER[item.rating],
      (item) => item.words,
    ).slice(0, MAX_ITEMS),
  };
}
