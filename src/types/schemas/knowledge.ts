import { z } from "zod";

export const KNOWLEDGE_MATERIALS = [
  "hard_numbers",
  "case_studies",
  "scope_audience",
  "source_urls",
  "differentiators",
] as const;
export type KnowledgeMaterial = (typeof KNOWLEDGE_MATERIALS)[number];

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
type KnowledgeFileType = keyof typeof KNOWLEDGE_FILE_TYPES;

export function knowledgeFileType(fileName: string): KnowledgeFileType | null {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  return isKnowledgeFileType(extension) ? extension : null;
}

function isKnowledgeFileType(
  extension: string,
): extension is KnowledgeFileType {
  return Object.hasOwn(KNOWLEDGE_FILE_TYPES, extension);
}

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

export const KNOWLEDGE_MATERIAL_LABELS: Record<KnowledgeMaterial, string> = {
  hard_numbers: "Hard numbers",
  case_studies: "Case studies",
  scope_audience: "Service scope & audience",
  source_urls: "Source URLs",
  differentiators: "Differentiators",
};

const knowledgeCatalogNameSchema = z.string().trim().min(1).max(120);
const projectIdField = z.string().min(1);
const idField = z.string().min(1);

export const knowledgeProjectSchema = z.object({ projectId: projectIdField });

export const listKnowledgeSchema = z.object({
  projectId: projectIdField,
  base: knowledgeListBaseSchema.default("all"),
  catalogId: idField.optional(),
  q: z.string().trim().max(200).optional(),
});

export const createCatalogSchema = z.object({
  projectId: projectIdField,
  name: knowledgeCatalogNameSchema,
  base: z.enum(KNOWLEDGE_BASES),
  parentId: idField.optional(),
});

export const renameCatalogSchema = z.object({
  projectId: projectIdField,
  catalogId: idField,
  name: knowledgeCatalogNameSchema,
});

export const moveCatalogSchema = z.object({
  projectId: projectIdField,
  catalogId: idField,
  targetBase: z.enum(KNOWLEDGE_BASES),
});

export const knowledgeItemsSchema = z
  .object({
    projectId: projectIdField,
    catalogIds: z.array(idField).max(100).default([]),
    documentIds: z.array(idField).max(100).default([]),
  })
  .refine(
    (v) => v.catalogIds.length + v.documentIds.length > 0,
    "Select at least one item.",
  );

export const addKnowledgeTextSchema = z.object({
  projectId: projectIdField,
  catalogId: idField,
  name: knowledgeDocumentNameSchema,
  text: knowledgeTextSchema,
});

export const addKnowledgeUrlSchema = z.object({
  projectId: projectIdField,
  catalogId: idField,
  url: knowledgeUrlSchema,
  name: knowledgeDocumentNameSchema.optional(),
});

export const retryKnowledgeDocumentSchema = z.object({
  projectId: projectIdField,
  documentId: idField,
});

const knowledgeUploadSchema = z.object({
  projectId: projectIdField,
  catalogId: idField,
  file: z
    .instanceof(File)
    .refine(
      (f) => f.size > 0 && f.size <= KNOWLEDGE_MAX_FILE_BYTES,
      "Files can be up to 10 MB.",
    )
    .refine(
      (f) => knowledgeFileType(f.name) !== null,
      "Use a PDF, DOCX, TXT, MD or HTML file.",
    ),
});

/** Server function validator for the upload FormData (projectId, catalogId, file). */
export function parseKnowledgeUpload(data: unknown) {
  if (!(data instanceof FormData)) throw new Error("Expected FormData");
  return knowledgeUploadSchema.parse({
    projectId: data.get("projectId"),
    catalogId: data.get("catalogId"),
    file: data.get("file"),
  });
}

export const knowledgeSearchSchema = z.object({
  tab: z.enum(["folders", "profile"]).catch("folders").default("folders"),
});
