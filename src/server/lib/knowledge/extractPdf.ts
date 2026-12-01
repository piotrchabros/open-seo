import { KNOWLEDGE_MAX_DOCUMENT_CHARS } from "@/types/schemas/knowledge";

/**
 * Text-layer extraction only; scanned PDFs yield an empty string. Reads page by
 * page and stops once the per-document cap is reached, so a long PDF is never
 * held in memory as text.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  // Lazy so the PDF engine stays out of the eager worker bundle.
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  try {
    const pages: string[] = [];
    let length = 0;
    for (
      let n = 1;
      n <= pdf.numPages && length < KNOWLEDGE_MAX_DOCUMENT_CHARS;
      n++
    ) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      const text = items
        .map((item) =>
          "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "",
        )
        .join("");
      pages.push(text);
      length += text.length + 1;
    }
    // Same normalisation as unpdf's extractText({ mergePages: true }).
    return pages
      .join("\n")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  } finally {
    await pdf.loadingTask.destroy();
  }
}
