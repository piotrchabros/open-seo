import { z } from "zod";

export const KNOWLEDGE_MATERIALS = [
  "hard_numbers",
  "case_studies",
  "scope_audience",
  "source_urls",
  "differentiators",
] as const;
export type KnowledgeMaterial = (typeof KNOWLEDGE_MATERIALS)[number];

export const KNOWLEDGE_MATERIAL_LABELS: Record<KnowledgeMaterial, string> = {
  hard_numbers: "Hard numbers",
  case_studies: "Case studies",
  scope_audience: "Service scope & audience",
  source_urls: "Source URLs",
  differentiators: "Differentiators",
};

export const KNOWLEDGE_DOCUMENT_KINDS = ["file", "text", "url"] as const;
export const KNOWLEDGE_DOCUMENT_STATUSES = [
  "processing",
  "ready",
  "failed",
] as const;

/** Where a catalog lives. */
export const KNOWLEDGE_BASES = ["project", "shared"] as const;
export type KnowledgeBase = (typeof KNOWLEDGE_BASES)[number];

export const KNOWLEDGE_LIST_BASES = [
  "project",
  "shared",
  "all",
  "trash",
] as const;
export type KnowledgeListBase = (typeof KNOWLEDGE_LIST_BASES)[number];

export const KNOWLEDGE_MAX_DOCUMENT_CHARS = 200_000;
export const KNOWLEDGE_MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Keyed by lowercase file extension. */
export const KNOWLEDGE_FILE_TYPES = {
  pdf: { mimeType: "application/pdf" },
  docx: {
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  txt: { mimeType: "text/plain" },
  md: { mimeType: "text/markdown" },
  html: { mimeType: "text/html" },
  htm: { mimeType: "text/html" },
} as const;
export type KnowledgeFileType = keyof typeof KNOWLEDGE_FILE_TYPES;

export function knowledgeFileType(fileName: string): KnowledgeFileType | null {
  const extension = fileName.split(".").pop()?.toLowerCase();
  return extension && Object.hasOwn(KNOWLEDGE_FILE_TYPES, extension)
    ? (extension as KnowledgeFileType)
    : null;
}

export const knowledgeCatalogNameSchema = z.string().trim().min(1).max(120);
export const knowledgeDocumentNameSchema = z.string().trim().min(1).max(200);
export const knowledgeTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(KNOWLEDGE_MAX_DOCUMENT_CHARS);
export const knowledgeUrlSchema = z.url({ protocol: /^https?$/ }).max(2048);
export const knowledgeListBaseSchema = z.enum(KNOWLEDGE_LIST_BASES);

export type KnowledgeCatalogView = {
  id: string;
  name: string;
  parentId: string | null;
  topic: string | null;
  base: KnowledgeBase;
  documentCount: number;
  chars: number;
  coverage: KnowledgeMaterial[];
  deletedAt: string | null;
  updatedAt: string;
};

export type KnowledgeDocumentView = {
  id: string;
  catalogId: string;
  catalogName: string;
  base: KnowledgeBase;
  kind: (typeof KNOWLEDGE_DOCUMENT_KINDS)[number];
  name: string;
  mimeType: string | null;
  sourceUrl: string | null;
  charCount: number;
  status: (typeof KNOWLEDGE_DOCUMENT_STATUSES)[number];
  error: string | null;
  coverage: KnowledgeMaterial[];
  deletedAt: string | null;
  updatedAt: string;
};

export type KnowledgeListResult = {
  catalogs: KnowledgeCatalogView[];
  trashedCatalogs: KnowledgeCatalogView[];
  documents: KnowledgeDocumentView[];
  usage: { chars: number; limit: number | null };
  taggingAvailable: boolean;
};
