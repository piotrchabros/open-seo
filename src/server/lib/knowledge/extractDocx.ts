import { unzipSync } from "fflate";
import { Parser } from "htmlparser2";
import { AppError } from "@/server/lib/errors";

const DOCUMENT_XML = "word/document.xml";
/** Zip-bomb guard: refuse entries that inflate past this many bytes. */
const MAX_DOCUMENT_XML_BYTES = 20_000_000;

export function extractDocxText(bytes: Uint8Array): string {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (file) => {
        if (file.name !== DOCUMENT_XML) return false;
        if (file.originalSize > MAX_DOCUMENT_XML_BYTES) {
          throw new AppError(
            "VALIDATION_ERROR",
            "This DOCX is too large to read.",
          );
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("VALIDATION_ERROR", "This is not a valid DOCX file.");
  }
  const xml = entries[DOCUMENT_XML];
  if (!xml) {
    throw new AppError("VALIDATION_ERROR", "This is not a valid DOCX file.");
  }

  let out = "";
  let inText = false;
  const parser = new Parser(
    {
      onopentag(name) {
        if (name === "w:t") inText = true;
        else if (name === "w:tab") out += "\t";
        else if (name === "w:br" || name === "w:cr") out += "\n";
      },
      ontext(text) {
        if (inText) out += text;
      },
      onclosetag(name) {
        if (name === "w:t") inText = false;
        else if (name === "w:p") out += "\n";
      },
    },
    { xmlMode: true },
  );
  parser.write(new TextDecoder().decode(xml));
  parser.end();
  return out;
}
