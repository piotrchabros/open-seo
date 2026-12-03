import { marked } from "marked";
import type { Token } from "marked";

/** Paragraphs the way `walkBlocks` numbers them: top-level and blockquoted, never in lists. */
function countParagraphs(tokens: Token[]): number {
  let count = 0;
  for (const token of tokens) {
    if (token.type === "paragraph") count++;
    else if (token.type === "blockquote" && "tokens" in token && token.tokens) {
      count += countParagraphs(token.tokens);
    }
  }
  return count;
}

/**
 * Source range of the 1-based `paragraph`, numbered as the article checker does.
 * A paragraph inside a blockquote resolves to the whole blockquote.
 */
export function paragraphRange(
  markdown: string,
  paragraph: number,
): { start: number; end: number } | null {
  let seen = 0;
  let offset = 0;
  for (const token of marked.lexer(markdown)) {
    const start = offset;
    offset += token.raw.length;
    const count = countParagraphs([token]);
    seen += count;
    if (count > 0 && seen >= paragraph) {
      return { start, end: start + token.raw.trimEnd().length };
    }
  }
  return null;
}
