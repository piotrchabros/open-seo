import { paragraphRange } from "@/shared/article-check";

const FALLBACK_LINE_HEIGHT = 16;
const SCROLL_MARGIN = 8;

/** Selects the given 1-based paragraph in the editor and scrolls it into view. */
export function selectParagraph(
  textarea: HTMLTextAreaElement,
  paragraph: number,
): void {
  const range = paragraphRange(textarea.value, paragraph);
  if (!range) return;
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(range.start, range.end);
  const lineHeight =
    parseFloat(getComputedStyle(textarea).lineHeight) || FALLBACK_LINE_HEIGHT;
  const lines = textarea.value.slice(0, range.start).split("\n").length - 1;
  textarea.scrollTop = Math.max(0, lines * lineHeight - SCROLL_MARGIN);
  textarea.scrollIntoView({ block: "nearest" });
}
