/** Text-layer extraction only; scanned PDFs yield an empty string. */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  // Lazy so the PDF engine stays out of the eager worker bundle.
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}
