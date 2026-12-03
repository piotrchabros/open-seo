import type {
  ContentIndexState,
  ContentLibraryRow,
  ContentScore,
  ContentItemOrigin,
  ContentItemStatus,
} from "@/types/schemas/content";

export const STATUS_LABELS: Record<ContentItemStatus, string> = {
  brief: "Brief",
  draft: "Draft",
  ready: "Ready",
  published: "Published",
  tracked: "Tracked",
};

export const INDEX_LABELS: Record<ContentIndexState, string> = {
  submitted: "Submitted",
  indexed: "Indexed",
  not_indexed: "Not indexed",
  unknown: "Unknown",
};

export const SCORE_LABELS: Record<ContentScore, string> = {
  green: "Good",
  orange: "Fair",
  red: "Poor",
};

export const SCORE_DOT_CLASSES: Record<ContentScore, string> = {
  green: "bg-green-600",
  orange: "bg-amber-600",
  red: "bg-red-600",
};

export const ORIGIN_HINTS: Partial<Record<ContentItemOrigin, string>> = {
  title: "From a title",
  optimize: "Optimizing an existing page",
};

export const isLive = (row: ContentLibraryRow) =>
  row.status === "published" || row.status === "tracked";

export const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
