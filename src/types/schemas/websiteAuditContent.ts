import type {
  RuleColor,
  RuleId,
  ScoreColor,
} from "@/shared/article-check/types";
import type { StructureProblem } from "@/shared/website-audit-fixes";

// Content shapes of the website audit: the summary's checked page sample and
// structure counts, and the pages part's per-page structure rows.

/** Pages fetched and run through the article checker (services and articles). */
export const WEBSITE_AUDIT_CONTENT_SAMPLE = 15;
/** Rows per call of the pages part (~250 chars a row keeps it under the AI Agent's 32K tool output). */
export const WEBSITE_AUDIT_PAGES_PER_CALL = 100;

export type KeyphraseSource = "ranking" | "h1" | "title";
export type AnalysedPageKind = "service" | "article" | "page";

export type CheckedContentPage = {
  url: string;
  title: string | null;
  kind: AnalysedPageKind;
  words: number;
  seo: ScoreColor;
  readability: ScoreColor;
  /** Null when there was nothing to derive a keyphrase from. */
  keyphrase: {
    text: string;
    source: KeyphraseSource;
    /** Ranking source only. */
    position: number | null;
    /** Ranking source only. */
    searchVolume: number | null;
    count: number;
    /** Percent. */
    density: number;
    densityColor: RuleColor;
    /** "na" when the keyphrase was taken from the title. */
    inTitle: RuleColor;
    /** Null without an H1, or when the keyphrase was taken from the H1. */
    inH1: boolean | null;
    inIntroduction: RuleColor;
    /** "na" under 2 subheadings. */
    inSubheadings: RuleColor;
    inMetaDescription: RuleColor;
    inSlug: RuleColor;
  } | null;
  failing: { id: RuleId; color: RuleColor; value: string | number | null }[];
};

export type ContentStructureCounts = {
  /** Indexable 2xx pages counted. */
  pages: number;
  missingH1: number;
  multipleH1: number;
  headingSkips: number;
  /** No H2 and at least 300 words. */
  noSubheadings: number;
  /** Pages with at least one question heading; null when the audit predates question counting. */
  withQuestions: number | null;
  /** Null when no page had the signal stored (an older audit). */
  faqSections: number | null;
  faqSchemas: number | null;
  faqWithoutSchema: number | null;
};

export type ContentStructureRow = {
  url: string;
  depth: number | null;
  words: number;
  h1: number;
  /** Cut to 100 characters. */
  h1Text: string | null;
  h2: number;
  h3: number;
  headingSkip: boolean;
  questions: number | null;
  faqSection: boolean | null;
  faqSchema: boolean | null;
  problems: StructureProblem[];
};

export type WebsiteAuditPages = {
  siteAuditId: string;
  readinessAuditId: string | null;
  url: string;
  state: "running" | "ready";
  progress: string | null;
  structure: ContentStructureCounts | null;
  /** Given once for every row's problems. */
  fixes: Record<StructureProblem, string>;
  total: number;
  offset: number;
  nextOffset: number | null;
  /** At most 100: most problems first, then crawl depth, then URL. */
  items: ContentStructureRow[];
};
