import {
  KNOWLEDGE_FILE_TYPES,
  KNOWLEDGE_MAX_DOCUMENT_CHARS,
  KNOWLEDGE_MAX_FILE_BYTES,
  knowledgeFileType,
} from "@/types/schemas/knowledge";
import { AppError } from "@/server/lib/errors";
import { extractDocxText } from "@/server/lib/knowledge/extractDocx";
import { extractPdfText } from "@/server/lib/knowledge/extractPdf";

/** Trim, collapse blank-line runs and cap at the per-document limit. */
export function capKnowledgeText(text: string): string {
  return text
    .trim()
    .replace(/\n{3,}/g, "\n\n")
    .slice(0, KNOWLEDGE_MAX_DOCUMENT_CHARS);
}

function startsWith(bytes: Uint8Array, signature: string): boolean {
  return signature.split("").every((ch, i) => bytes[i] === ch.charCodeAt(0));
}

function decodeText(bytes: Uint8Array): string {
  const notText = new AppError("VALIDATION_ERROR", "This is not a text file.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw notText;
  }
  if (text.includes("\u0000")) throw notText;
  return text;
}

export async function extractKnowledgeFile(
  file: File,
): Promise<{ text: string; mimeType: string }> {
  const type = knowledgeFileType(file.name);
  if (!type) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Unsupported file type. Use PDF, DOCX, TXT, MD or HTML.",
    );
  }
  if (file.size > KNOWLEDGE_MAX_FILE_BYTES) {
    throw new AppError(
      "VALIDATION_ERROR",
      "This file is too large (10 MB max).",
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());

  let text: string;
  if (type === "pdf") {
    if (!startsWith(bytes, "%PDF-")) {
      throw new AppError("VALIDATION_ERROR", "This is not a PDF file.");
    }
    text = await extractPdfText(bytes);
  } else if (type === "docx") {
    if (!startsWith(bytes, "PK\x03\x04")) {
      throw new AppError("VALIDATION_ERROR", "This is not a DOCX file.");
    }
    text = extractDocxText(bytes);
  } else if (type === "html" || type === "htm") {
    const { analyzeHtml } = await import("@/server/lib/audit/page-analyzer");
    text = analyzeHtml(
      decodeText(bytes),
      "https://knowledge.invalid/",
      200,
      0,
      { keepBlockBreaks: true },
    ).bodyText;
  } else {
    text = decodeText(bytes);
  }

  const capped = capKnowledgeText(text);
  if (!capped) {
    throw new AppError(
      "VALIDATION_ERROR",
      "No readable text found (scanned PDFs are not supported).",
    );
  }
  return { text: capped, mimeType: KNOWLEDGE_FILE_TYPES[type].mimeType };
}
