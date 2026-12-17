import { z } from "zod";
import {
  CONTENT_STYLE_KEYS,
  type ContentStyleKey,
} from "@/shared/content-styles";
import { SCORE_COLORS, type ScoreColor } from "@/shared/article-check/types";
import type { ErrorCode } from "@/shared/error-codes";
import {
  KNOWLEDGE_MAX_FILE_BYTES,
  knowledgeFileType,
  type KnowledgeMaterial,
} from "@/types/schemas/knowledge";
import type { ReadinessCheck } from "@/types/schemas/readiness";

export const CONTENT_RECOMMENDATION_TYPES = [
  "write",
  "publish",
  "index",
  "optimize",
  "sponsor",
] as const;
export type ContentRecommendationType =
  (typeof CONTENT_RECOMMENDATION_TYPES)[number];

export const CONTENT_RECOMMENDATION_SOURCES = [
  "visibility",
  "brand_gap",
  "schema",
  "readiness",
  "ads",
] as const;
export type ContentRecommendationSource =
  (typeof CONTENT_RECOMMENDATION_SOURCES)[number];

export const CONTENT_RECOMMENDATION_STATUSES = [
  "open",
  "done",
  "dismissed",
] as const;

export const CONTENT_ITEM_ORIGINS = ["prompt", "title", "optimize"] as const;
export type ContentItemOrigin = (typeof CONTENT_ITEM_ORIGINS)[number];

export const CONTENT_ITEM_STATUSES = [
  "brief",
  "draft",
  "ready",
  "published",
  "tracked",
] as const;
export type ContentItemStatus = (typeof CONTENT_ITEM_STATUSES)[number];

export const CONTENT_GENERATION_STATUSES = [
  "queued",
  "running",
  "failed",
] as const;
export type ContentGenerationStatus =
  (typeof CONTENT_GENERATION_STATUSES)[number];

export const CONTENT_INDEX_STATES = [
  "submitted",
  "indexed",
  "not_indexed",
  "unknown",
] as const;
export type ContentIndexState = (typeof CONTENT_INDEX_STATES)[number];

export const CONTENT_VERSION_KINDS = [
  "brief",
  "generated",
  "edited",
  "source_import",
  "revised",
] as const;
export type ContentVersionKind = (typeof CONTENT_VERSION_KINDS)[number];

/** Kinds that hold the article body; the latest of these is checked and shown. */
export const CONTENT_BODY_KINDS = [
  "generated",
  "edited",
  "source_import",
  "revised",
] as const satisfies readonly ContentVersionKind[];

export const CONTENT_REVISION_STATUSES = [
  "used",
  "not_used",
  "skipped",
] as const;
export type ContentRevisionStatus = (typeof CONTENT_REVISION_STATUSES)[number];

export const CONTENT_SCORES = SCORE_COLORS;
export type ContentScore = ScoreColor;

/** NUL removed, whitespace collapsed, trimmed. */
export function cleanSeoText(value: string): string {
  return value.replaceAll("\0", "").replace(/\s+/g, " ").trim();
}

export const normalizeKeyphrase = (value: string) =>
  cleanSeoText(value).toLocaleLowerCase();

const SLUG_RE = /^(?:[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)?$/u;

export const CONTENT_SOURCE_EXCERPT_CHARS = 4000;
export const CONTENT_MAX_SOURCE_CHARS = 50_000;
export const CONTENT_MAX_BRIEF_CHARS = 20_000;

export const UNVERIFIED_MARK_OPEN = "<mark data-unverified>";
export const UNVERIFIED_MARK_CLOSE = "</mark>";

const projectId = z.string().min(1);
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("YYYY-MM-DD (UTC day, inclusive)");
const url = z.url({ protocol: /^https?$/ }).max(2048);

export const contentOverviewSchema = z.object({
  projectId,
  from: isoDay,
  to: isoDay,
  recType: z.enum(CONTENT_RECOMMENDATION_TYPES).optional(),
  libraryStatus: z.enum(CONTENT_ITEM_STATUSES).optional(),
  indexState: z.enum(CONTENT_INDEX_STATES).optional(),
  q: z.string().trim().max(200).optional(),
  needsWork: z.boolean().optional(),
});

export const contentRecommendationsSchema = z.object({
  projectId,
  type: z.enum(CONTENT_RECOMMENDATION_TYPES).optional(),
});

export const setContentRecommendationStatusSchema = z.object({
  projectId,
  recommendationId: z.string().min(1),
  status: z.enum(["done", "dismissed"]),
});

// The service enforces which fields each origin requires, so the MCP tools
// can still read `.shape` (a refine would remove it).
export const createContentItemSchema = z.object({
  projectId,
  origin: z.enum(CONTENT_ITEM_ORIGINS),
  promptId: z.string().min(1).optional(),
  revisesItemId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  sourceText: z.string().trim().min(1).max(CONTENT_MAX_SOURCE_CHARS).optional(),
  sourceUrl: url.optional(),
});

const contentUploadSchema = z.object({
  projectId,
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

/** Server function validator for the optimize upload FormData (projectId, file). */
export function parseContentUpload(data: unknown) {
  if (!(data instanceof FormData)) throw new Error("Expected FormData");
  return contentUploadSchema.parse({
    projectId: data.get("projectId"),
    file: data.get("file"),
  });
}

export const saveContentStepSchema = z.object({
  projectId,
  itemId: z.string().min(1),
  step: z.enum(["knowledge", "style", "brief", "prompt"]),
  documentIds: z.array(z.string().min(1)).max(50).optional(),
  style: z.enum(CONTENT_STYLE_KEYS).optional(),
  briefMarkdown: z.string().max(CONTENT_MAX_BRIEF_CHARS).optional(),
});

// Used by generateArticle and getItem.
export const contentItemRefSchema = z.object({
  projectId,
  itemId: z.string().min(1),
});

// undefined keeps a field, "" clears it.
export const saveContentSeoSchema = contentItemRefSchema.extend({
  focusKeyphrase: z
    .string()
    .max(1000)
    .transform(normalizeKeyphrase)
    .pipe(z.string().max(100))
    .optional(),
  synonyms: z
    .array(
      z.string().max(1000).transform(cleanSeoText).pipe(z.string().max(100)),
    )
    .max(5)
    .optional(),
  seoTitle: z
    .string()
    .max(1000)
    .transform(cleanSeoText)
    .pipe(z.string().max(200))
    .optional(),
  metaDescription: z
    .string()
    .max(2000)
    .transform(cleanSeoText)
    .pipe(z.string().max(320))
    .optional(),
  slug: z
    .string()
    .max(1000)
    .transform((s) => cleanSeoText(s).toLocaleLowerCase())
    .pipe(
      z
        .string()
        .max(100)
        .regex(SLUG_RE, "Use letters, digits and single hyphens."),
    )
    .optional(),
  cornerstone: z.boolean().optional(),
  noindex: z.boolean().optional(),
  canonicalUrl: z.union([z.literal(""), url]).optional(),
});

export const contentVersionRefSchema = contentItemRefSchema.extend({
  versionId: z.string().min(1),
});

export const saveContentVersionSchema = contentItemRefSchema.extend({
  bodyMarkdown: z.string().min(1).max(200_000),
});

export const updateContentStatusSchema = contentItemRefSchema
  .extend({
    status: z.enum(["draft", "ready", "published"]),
    publicationUrl: url.optional(),
  })
  .refine((v) => v.status !== "published" || !!v.publicationUrl, {
    message: "Add the URL where the article is published.",
    path: ["publicationUrl"],
  });

export const requestIndexingSchema = z.object({
  projectId,
  itemIds: z.array(z.string().min(1)).min(1).max(25),
});

export type ContentVersionView = {
  id: string;
  kind: ContentVersionKind;
  bodyMarkdown: string;
  createdBy: string;
  createdAt: string;
};

export type ContentChangeView = {
  id: string;
  position: number;
  check: ReadinessCheck | null;
  summary: string;
  beforeText: string | null;
  afterText: string | null;
};

export type ContentSeoView = {
  focusKeyphrase: string | null;
  synonyms: string[];
  seoTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
  cornerstone: boolean;
  noindex: boolean;
  canonicalUrl: string | null;
  seoScore: ContentScore | null;
  readabilityScore: ContentScore | null;
};

type ReadinessCount = { passed: number; applicable: number };

export type ContentItemView = {
  id: string;
  origin: ContentItemOrigin;
  title: string;
  style: ContentStyleKey;
  status: ContentItemStatus;
  generationStatus: ContentGenerationStatus | null;
  /** Set when generationStatus is failed. */
  generationError: ErrorCode | null;
  promptId: string | null;
  proposedPrompt: string | null;
  prompt: string | null;
  authorId: string;
  publicationUrl: string | null;
  publishedAt: string | null;
  indexState: ContentIndexState | null;
  indexCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
  citations: number;
  /** Latest kind=brief version. */
  brief: ContentVersionView | null;
  /** Latest of generated | edited | source_import | revised. */
  latest: ContentVersionView | null;
  /** Newest first. */
  versions: {
    id: string;
    kind: ContentVersionKind;
    createdBy: string;
    createdAt: string;
  }[];
  sources: {
    id: string;
    documentId: string | null;
    title: string;
    chars: number;
  }[];
  /** n/5 = covered.length */
  coverage: { covered: KnowledgeMaterial[]; missing: KnowledgeMaterial[] };
  /** Counted in wizard_chars. */
  knowledgeBudget: { used: number; limit: number | null };
  /** Monthly article allowance; limit null off hosted. */
  articleUsage: { used: number; limit: number | null; resetsAt: string };
  /** Credits a generation needs before it starts (hosted pre-check); null off hosted, where OpenRouter bills the key directly. */
  estimatedCredits: number | null;
  /** Optimize items: changes of the latest generated version, else []. */
  changes: ContentChangeView[];
  /** Optimize items only. */
  readiness: { before: ReadinessCount; after: ReadinessCount | null } | null;
  seo: ContentSeoView;
  /** Other items of the project with the same keyphrase (at most 20). */
  usedKeyphrases: { itemId: string; title: string }[];
  projectDomain: string | null;
  /** ISO 639-1; the checker's language. */
  language: string;
  /** Up to 5 project keywords found in the latest body, by volume; [] when a keyphrase is set or there is no body. */
  keyphraseSuggestions: string[];
  /** The last generation's revision round against red rules; null when none ran. */
  revision: {
    status: ContentRevisionStatus;
    redBefore: number;
    redAfter: number | null;
  } | null;
};

export type ContentRecommendationView = {
  id: string;
  type: ContentRecommendationType;
  source: ContentRecommendationSource;
  reasonKey: string;
  priority: number;
  promptId: string | null;
  prompt: string | null;
  contentItemId: string | null;
  itemTitle: string | null;
  url: string | null;
  createdAt: string;
};

export type ContentRecommendationList = {
  recommendations: ContentRecommendationView[];
  counts: Record<ContentRecommendationType, number>;
};

export type ContentLibraryRow = {
  id: string;
  title: string;
  origin: ContentItemOrigin;
  status: ContentItemStatus;
  generationStatus: ContentGenerationStatus | null;
  promptId: string | null;
  prompt: string | null;
  authorId: string;
  authorName: string | null;
  publicationUrl: string | null;
  publishedAt: string | null;
  indexState: ContentIndexState | null;
  indexCheckedAt: string | null;
  citations: number;
  updatedAt: string;
  seoScore: ContentScore | null;
  readabilityScore: ContentScore | null;
};

export type ContentOverview = ContentRecommendationList & {
  chart: {
    month: string;
    written: number;
    published: number;
    indexed: number;
  }[];
  indexationRate: number | null;
  library: ContentLibraryRow[];
};

export const contentSearchSchema = z.object({
  tab: z
    .enum(["overview", "topics", "plan", "content", "templates"])
    .catch("content")
    .default("content"),
});

export const CONTENT_WIZARD_STEPS = [
  "prompt",
  "knowledge",
  "style",
  "brief",
  "article",
] as const;
export type ContentWizardStep = (typeof CONTENT_WIZARD_STEPS)[number];

export const contentWizardSearchSchema = z.object({
  itemId: z.string().min(1).optional().catch(undefined),
  step: z.enum(CONTENT_WIZARD_STEPS).optional().catch(undefined),
});
