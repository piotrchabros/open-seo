/**
 * Checks every crawled page's content structure from signals the crawl
 * stored: H1 count and text, subheadings, heading-level skips, question
 * headings, an FAQ section and FAQPage markup. A null signal (an audit from
 * before it was stored) is never counted or turned into a problem.
 */
import { sortBy } from "remeda";
import type { StructureProblem } from "@/shared/website-audit-fixes";
import type {
  ContentStructureCounts,
  ContentStructureRow,
} from "@/types/schemas/websiteAuditContent";

const SUBHEADING_WORDS = 300;
const MAX_H1_TEXT = 100;

type StructurePage = {
  url: string;
  crawlDepth: number | null;
  wordCount: number;
  h1Count: number;
  h1Text: string | null;
  h2Count: number;
  h3Count: number;
  questionCount: number | null;
  hasFaqSection: boolean | null;
  hasFaqSchema: boolean | null;
};

function problemsOf(
  page: StructurePage,
  headingSkip: boolean,
): StructureProblem[] {
  const problems: StructureProblem[] = [];
  if (page.h1Count === 0) problems.push("no_h1");
  if (page.h1Count > 1) problems.push("multiple_h1");
  if (headingSkip) problems.push("heading_skip");
  if (page.h2Count === 0 && page.wordCount >= SUBHEADING_WORDS) {
    problems.push("no_subheadings");
  }
  if (page.hasFaqSection === true && page.hasFaqSchema === false) {
    problems.push("faq_without_schema");
  }
  return problems;
}

/** Pages where the signal holds, or null when no page has the signal stored. */
function countSignal(
  pages: StructurePage[],
  signal: (page: StructurePage) => boolean | null,
): number | null {
  const values = pages.map(signal).filter((value) => value !== null);
  return values.length > 0 ? values.filter(Boolean).length : null;
}

/** Counts over every page, and one row per page: most problems first, then crawl depth, then URL. */
export function buildContentStructure(
  pages: StructurePage[],
  headingSkipUrls: ReadonlySet<string>,
): { counts: ContentStructureCounts; rows: ContentStructureRow[] } {
  const rows = pages.map(
    (page): ContentStructureRow => ({
      url: page.url,
      depth: page.crawlDepth,
      words: page.wordCount,
      h1: page.h1Count,
      h1Text: page.h1Text?.slice(0, MAX_H1_TEXT) ?? null,
      h2: page.h2Count,
      h3: page.h3Count,
      headingSkip: headingSkipUrls.has(page.url),
      questions: page.questionCount,
      faqSection: page.hasFaqSection,
      faqSchema: page.hasFaqSchema,
      problems: problemsOf(page, headingSkipUrls.has(page.url)),
    }),
  );
  const withProblem = (problem: StructureProblem) =>
    rows.filter((row) => row.problems.includes(problem)).length;
  const faqSections = countSignal(pages, (page) => page.hasFaqSection);
  const faqSchemas = countSignal(pages, (page) => page.hasFaqSchema);
  return {
    counts: {
      pages: pages.length,
      missingH1: withProblem("no_h1"),
      multipleH1: withProblem("multiple_h1"),
      headingSkips: withProblem("heading_skip"),
      noSubheadings: withProblem("no_subheadings"),
      withQuestions: countSignal(pages, (page) =>
        page.questionCount === null ? null : page.questionCount > 0,
      ),
      faqSections,
      faqSchemas,
      faqWithoutSchema:
        faqSections === null || faqSchemas === null
          ? null
          : withProblem("faq_without_schema"),
    },
    rows: sortBy(
      rows,
      [(row) => row.problems.length, "desc"],
      (row) => row.depth ?? Number.POSITIVE_INFINITY,
      (row) => row.url,
    ),
  };
}
