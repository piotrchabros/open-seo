import { marked } from "marked";
import type { MarkedToken, Token, Tokens } from "marked";
import type {
  LanguageModule,
  LinkKind,
  Paragraph,
  Section,
  Sentence,
  Subheading,
  TextModel,
} from "./types";

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

const SENTENCE_END = /[.!?…]+(?=\s|$)/g;
const TOKEN_BEFORE_END = /[\p{L}\p{N}.]+$/u;
const ATTRIBUTE = /\b(alt|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const NON_PAGE_SCHEME = /^(?:mailto|tel|javascript|data):/i;

const MARKED_TYPES = new Set<string>([
  "blockquote",
  "br",
  "checkbox",
  "code",
  "codespan",
  "def",
  "del",
  "em",
  "escape",
  "heading",
  "hr",
  "html",
  "image",
  "link",
  "list",
  "list_item",
  "paragraph",
  "space",
  "strong",
  "table",
  "text",
]);

function isMarked(token: Token): token is MarkedToken {
  return MARKED_TYPES.has(token.type);
}

// ---- sentences ----

function isBoundary(
  line: string,
  index: number,
  end: number,
  language: LanguageModule,
): boolean {
  // Only a lone "." can belong to an abbreviation, an initial or a lower-case continuation.
  if (line.slice(index, end) !== ".") return true;
  // A short window keeps the end-anchored regex linear on long lines.
  const window = line.slice(Math.max(0, index - 40), index);
  const before = TOKEN_BEFORE_END.exec(window)?.[0] ?? "";
  const token = before.toLowerCase().replace(/\.+$/, "");
  if (language.abbreviations.has(token)) return false;
  if (token.length === 1 && /\p{L}/u.test(token)) return false;
  const next = /\S/u.exec(line.slice(end))?.[0];
  return !(next && /\p{Ll}/u.test(next));
}

/** Offsets where sentences end inside one line, the line end included. */
function sentenceEnds(line: string, language: LanguageModule): number[] {
  const ends: number[] = [];
  for (const match of line.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (isBoundary(line, match.index, end, language)) ends.push(end);
  }
  ends.push(line.length);
  return ends;
}

export function splitSentences(
  text: string,
  language: LanguageModule,
  paragraph: number | null,
): Sentence[] {
  const sentences: Sentence[] = [];
  for (const line of text.split("\n")) {
    // One segmenter pass per line; words go to the sentence their offset falls in.
    const ends = sentenceEnds(line, language);
    const groups: string[][] = ends.map(() => []);
    let sentence = 0;
    for (const segment of segmenter.segment(line)) {
      if (!segment.isWordLike) continue;
      while (segment.index >= ends[sentence]) sentence++;
      groups[sentence].push(segment.segment.toLowerCase());
    }
    for (const words of groups) {
      if (words.length === 0) continue;
      sentences.push({ words, stems: words.map(language.stem), paragraph });
    }
  }
  return sentences;
}

// ---- links ----

function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}

function classifyLink(href: string, domain: string | null): LinkKind {
  const value = href.trim();
  if (value === "" || value.startsWith("#") || NON_PAGE_SCHEME.test(value)) {
    return "neither";
  }
  const absolute = value.startsWith("//") ? `https:${value}` : value;
  if (!/^https?:\/\//i.test(absolute)) return "internal";
  let host: string;
  try {
    host = normalizeDomain(new URL(absolute).hostname);
  } catch {
    return "neither";
  }
  if (domain === null) return "outbound";
  return host === domain || host.endsWith(`.${domain}`)
    ? "internal"
    : "outbound";
}

function readAttribute(tag: string, name: "alt" | "href"): string | null {
  for (const match of tag.matchAll(ATTRIBUTE)) {
    if (match[1]?.toLowerCase() === name) {
      return match[2] ?? match[3] ?? match[4] ?? "";
    }
  }
  return null;
}

// ---- walker ----

interface WalkState {
  language: LanguageModule;
  domain: string | null;
  words: number;
  sentences: Sentence[];
  paragraphs: Paragraph[];
  subheadings: Subheading[];
  sections: Section[];
  images: { alt: string }[];
  links: { href: string; kind: LinkKind }[];
  skipping: boolean; // inside an inline <script> or <style>
}

function addLink(state: WalkState, href: string) {
  state.links.push({ href, kind: classifyLink(href, state.domain) });
}

function addBody(state: WalkState, sentences: Sentence[]) {
  const words = sentences.reduce((sum, s) => sum + s.words.length, 0);
  state.sentences.push(...sentences);
  state.words += words;
  const section = state.sections.at(-1);
  if (section) section.words += words;
}

function inlineHtml(state: WalkState, tag: string): string {
  if (/^<(?:script|style)\b/i.test(tag) && !tag.endsWith("/>")) {
    state.skipping = true;
  } else if (/^<\/(?:script|style)\b/i.test(tag)) {
    state.skipping = false;
  } else if (!state.skipping && /^<img\b/i.test(tag)) {
    state.images.push({ alt: readAttribute(tag, "alt") ?? "" });
  } else if (!state.skipping && /^<a\b/i.test(tag)) {
    const href = readAttribute(tag, "href");
    if (href !== null) addLink(state, href);
  }
  return "";
}

function inlineToken(token: Token, state: WalkState): string {
  if (!isMarked(token)) return inlineTokens(token.tokens ?? [], state);
  if (token.type === "html") return inlineHtml(state, token.raw);
  if (state.skipping) return "";
  switch (token.type) {
    case "text":
      return token.tokens ? inlineTokens(token.tokens, state) : token.text;
    case "escape":
    case "codespan":
      return token.text;
    case "strong":
    case "em":
    case "del":
      return inlineTokens(token.tokens, state);
    case "link":
      addLink(state, token.href);
      return inlineTokens(token.tokens, state);
    case "image":
      state.images.push({ alt: token.text });
      return "";
    case "br":
      return "\n";
    default:
      return "";
  }
}

function inlineTokens(tokens: Token[], state: WalkState): string {
  return tokens.map((token) => inlineToken(token, state)).join("");
}

function inlineText(tokens: Token[], state: WalkState): string {
  state.skipping = false;
  return inlineTokens(tokens, state);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function walkHtmlBlock(state: WalkState, html: string) {
  const visible = html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
  for (const [tag] of visible.matchAll(/<img\b[^>]*>/gi)) {
    state.images.push({ alt: readAttribute(tag, "alt") ?? "" });
  }
  for (const [tag] of visible.matchAll(/<a\b[^>]*>/gi)) {
    const href = readAttribute(tag, "href");
    if (href !== null) addLink(state, href);
  }
  const text = decodeEntities(visible.replace(/<[^>]*>/g, " "));
  addBody(state, splitSentences(text, state.language, null));
}

function walkParagraph(state: WalkState, tokens: Token[]) {
  const index = state.paragraphs.length + 1;
  const linksBefore = state.links.length;
  const text = inlineText(tokens, state);
  const sentences = splitSentences(text, state.language, index);
  state.paragraphs.push({
    index,
    words: sentences.reduce((sum, s) => sum + s.words.length, 0),
    sentences,
    links: state.links.length - linksBefore,
  });
  addBody(state, sentences);
  const section = state.sections.at(-1);
  if (section && section.firstParagraph === null)
    section.firstParagraph = index;
}

function walkHeading(state: WalkState, token: Tokens.Heading) {
  if (token.depth !== 2 && token.depth !== 3) return;
  const index = state.subheadings.length + 1;
  state.subheadings.push({
    index,
    level: token.depth,
    text: inlineText(token.tokens, state),
  });
  state.sections.push({ heading: index, firstParagraph: null, words: 0 });
}

function walkTable(state: WalkState, token: Tokens.Table) {
  const cells = [token.header, ...token.rows].flat();
  for (const cell of cells) {
    const text = inlineText(cell.tokens, state);
    addBody(state, splitSentences(text, state.language, null));
  }
}

/** `inList` blocks (list items) contribute body text but never Paragraphs. */
function walkBlocks(tokens: Token[], state: WalkState, inList: boolean) {
  for (const token of tokens) {
    if (!isMarked(token)) continue;
    switch (token.type) {
      case "paragraph":
        if (inList) {
          const text = inlineText(token.tokens, state);
          addBody(state, splitSentences(text, state.language, null));
        } else {
          walkParagraph(state, token.tokens);
        }
        break;
      case "text": {
        const text = token.tokens
          ? inlineText(token.tokens, state)
          : token.text;
        addBody(state, splitSentences(text, state.language, null));
        break;
      }
      case "heading":
        walkHeading(state, token);
        break;
      case "list":
        for (const item of token.items) walkBlocks(item.tokens, state, true);
        break;
      case "table":
        walkTable(state, token);
        break;
      case "blockquote":
        walkBlocks(token.tokens, state, inList);
        break;
      case "html":
        walkHtmlBlock(state, token.raw);
        break;
      default:
        break;
    }
  }
}

export function buildTextModel(
  markdown: string,
  language: LanguageModule,
  projectDomain: string | null,
): TextModel {
  const state: WalkState = {
    language,
    domain: projectDomain === null ? null : normalizeDomain(projectDomain),
    words: 0,
    sentences: [],
    paragraphs: [],
    subheadings: [],
    sections: [{ heading: null, firstParagraph: null, words: 0 }],
    images: [],
    links: [],
    skipping: false,
  };
  walkBlocks(marked.lexer(markdown), state, false);
  const [lead] = state.sections;
  if (lead && lead.words === 0) state.sections.shift();
  return {
    words: state.words,
    sentences: state.sentences,
    paragraphs: state.paragraphs,
    subheadings: state.subheadings,
    sections: state.sections,
    images: state.images,
    links: state.links,
  };
}
