import type { AnalysisSource } from "@/types/schemas/growthAnalysis";

/** What each source is called and what it would add while it is missing. */
export const ANALYSIS_SOURCE_INFO: Record<
  AnalysisSource,
  { label: string; adds: string }
> = {
  ai_visibility: {
    label: "AI visibility",
    adds: "Prompts where competitors appear and your brand does not, and drops in visibility.",
  },
  search_console: {
    label: "Search Console",
    adds: "Pages close to the top results, and pages that lose clicks or positions.",
  },
  analytics: {
    label: "Google Analytics",
    adds: "Which pages bring key events, so that they rank higher.",
  },
  rank_tracking: {
    label: "Rank tracking",
    adds: "Keywords that lost positions.",
  },
  audit: {
    label: "Site audit",
    adds: "Technical problems and the pages they affect.",
  },
  readiness: {
    label: "AI readiness",
    adds: "Pages that AI assistants have trouble reading.",
  },
  schema: {
    label: "Schema markup",
    adds: "Missing or invalid structured data.",
  },
  indexing: {
    label: "Indexing",
    adds: "Published pages that search engines have not indexed.",
  },
  cited_pages: {
    label: "Cited pages",
    adds: "Pages cited in AI answers that name a competitor and omit your brand.",
  },
  brand_analysis: {
    label: "Brand analysis",
    adds: "Wrong statements about your brand in AI answers.",
  },
  bot_traffic: {
    label: "AI bot traffic",
    adds: "Pages where AI bots meet errors.",
  },
  content_topics: {
    label: "Content topics",
    adds: "Content topics with search demand.",
  },
};
