/**
 * Page-level signals for the AI-readiness checks that PageAnalysis does not
 * carry: heading text, lists/tables, prose paragraphs, and author/date
 * markers. Same streaming htmlparser2 approach as the audit page analyzer.
 */
import { Parser } from "htmlparser2";

export interface PageSignals {
  lang: string | null;
  headings: Array<{ level: number; text: string }>;
  listCount: number;
  tableCount: number;
  /** An <ol> opened right after a "how to" style heading. */
  howToList: boolean;
  firstParagraphAfterH1: string | null;
  /** First paragraph after each heading, before the next heading. */
  headingAnswers: Array<{ heading: string; answer: string }>;
  /** <p> and <li> text outside page chrome, joined with newlines. */
  paragraphText: string;
  hasAuthor: boolean;
  hasDate: boolean;
}

/** Subtrees whose text is not visible content. */
const NON_CONTENT_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "template",
]);
/** Page chrome: lists, tables and prose in here say nothing about the content. */
const CHROME_TAGS = new Set(["nav", "header", "footer", "aside"]);
const HEADING_LEVELS: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};
const HOW_TO_HEADING = /\bhow to\b|\bstep[- ]by[- ]step\b|^jak\s/iu;
const DATE_META_KEYS = new Set([
  "article:published_time",
  "article:modified_time",
  "date",
  "pubdate",
  "dcterms.created",
  "dcterms.modified",
]);
const DATE_ITEMPROPS = new Set(["datepublished", "datemodified"]);
const MAX_HEADINGS = 500;
const MAX_PARAGRAPH_CHARS = 200_000;

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function extractPageSignals(html: string): PageSignals {
  let lang: string | null = null;
  const headings: PageSignals["headings"] = [];
  let listCount = 0;
  let tableCount = 0;
  let howToList = false;
  let firstParagraphAfterH1: string | null = null;
  const headingAnswers: PageSignals["headingAnswers"] = [];
  let pendingHeading: string | null = null;
  let hasAuthor = false;
  let hasDate = false;

  let suppressDepth = 0;
  let chromeDepth = 0;
  let openHeading: { level: number; parts: string[] } | null = null;
  let latestHeadingIsHowTo = false;
  let sawH1 = false;
  // <p>/<li> nesting depth: text only counts while one is open.
  let blockDepth = 0;
  let blockParts: string[] = [];
  const paragraphs: string[] = [];
  let paragraphChars = 0;

  const flushBlock = (isParagraph: boolean) => {
    const text = collapse(blockParts.join(""));
    blockParts = [];
    if (!text) return;
    if (paragraphChars < MAX_PARAGRAPH_CHARS) {
      paragraphs.push(text);
      paragraphChars += text.length + 1;
    }
    if (isParagraph && sawH1 && firstParagraphAfterH1 === null) {
      firstParagraphAfterH1 = text;
    }
    if (isParagraph && pendingHeading !== null) {
      if (headingAnswers.length < MAX_HEADINGS) {
        headingAnswers.push({ heading: pendingHeading, answer: text });
      }
      pendingHeading = null;
    }
  };

  const parser = new Parser({
    onopentag(name, attribs) {
      if (NON_CONTENT_TAGS.has(name)) suppressDepth += 1;
      if (suppressDepth > 0) return;
      if (CHROME_TAGS.has(name)) chromeDepth += 1;
      const itemprop = attribs["itemprop"]?.toLowerCase();
      if (itemprop === "author") hasAuthor = true;
      if (itemprop && DATE_ITEMPROPS.has(itemprop)) hasDate = true;
      switch (name) {
        case "html":
          lang ??= attribs["lang"]?.trim() || null;
          break;
        case "meta": {
          const key = (attribs["name"] ?? attribs["property"])?.toLowerCase();
          if (key === "author") hasAuthor = true;
          if (key && DATE_META_KEYS.has(key)) hasDate = true;
          break;
        }
        case "a":
        case "link":
          if (attribs["rel"]?.toLowerCase().split(/\s+/).includes("author")) {
            hasAuthor = true;
          }
          break;
        case "time":
          if (attribs["datetime"]) hasDate = true;
          break;
        case "ul":
        case "ol":
          if (chromeDepth === 0) listCount += 1;
          if (name === "ol" && latestHeadingIsHowTo) howToList = true;
          break;
        case "table":
          if (chromeDepth === 0) tableCount += 1;
          break;
        case "p":
        case "li":
          if (chromeDepth === 0) {
            flushBlock(false);
            blockDepth += 1;
          }
          break;
      }
      const level = HEADING_LEVELS[name];
      if (level !== undefined && !openHeading) {
        openHeading = { level, parts: [] };
      }
    },
    ontext(text) {
      if (suppressDepth > 0) return;
      openHeading?.parts.push(text);
      if (blockDepth > 0 && chromeDepth === 0) blockParts.push(text);
    },
    onclosetag(name) {
      if (NON_CONTENT_TAGS.has(name)) {
        if (suppressDepth > 0) suppressDepth -= 1;
        return;
      }
      if (suppressDepth > 0) return;
      if (CHROME_TAGS.has(name) && chromeDepth > 0) chromeDepth -= 1;
      if (name === "p" || name === "li") {
        if (blockDepth > 0) {
          flushBlock(name === "p");
          blockDepth -= 1;
        }
      }
      if (openHeading && HEADING_LEVELS[name] === openHeading.level) {
        const text = collapse(openHeading.parts.join(""));
        if (text && headings.length < MAX_HEADINGS) {
          headings.push({ level: openHeading.level, text });
        }
        latestHeadingIsHowTo = HOW_TO_HEADING.test(text);
        pendingHeading = text && chromeDepth === 0 ? text : null;
        if (openHeading.level === 1) sawH1 = true;
        openHeading = null;
      }
    },
  });
  parser.write(html);
  parser.end();

  return {
    lang,
    headings,
    listCount,
    tableCount,
    howToList,
    firstParagraphAfterH1,
    headingAnswers,
    paragraphText: paragraphs.join("\n").slice(0, MAX_PARAGRAPH_CHARS),
    hasAuthor,
    hasDate,
  };
}
