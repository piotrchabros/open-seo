import { z } from "zod";
import { resolveGoogleRedirect } from "@/shared/google-serp-url";
import { normalizeCitationUrl } from "@/shared/safe-url";
import type { AiEngine } from "@/shared/ai-visibility";
import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import {
  fanOutQueriesSchema,
  type LlmResponseResult,
} from "@/server/lib/dataforseoLlmSchemas";

const optionalMarkdown = z.string().max(1_000_000).nullish();
const sourceList = z.array(z.unknown()).max(2_000).nullish();
const resultSchema = z.object({
  datetime: z.string().max(100).nullish(),
  // ChatGPT and Gemini LLM Scraper fields.
  markdown: optionalMarkdown,
  sources: sourceList,
  // Google organic and AI Mode SERP field.
  items: z.array(z.unknown()).max(500).nullish(),
  fan_out_queries: fanOutQueriesSchema,
});
const aiOverviewElementSchema = z.object({
  type: z.string().nullish(),
  references: sourceList,
  // A shopping element's product cards, and its text with each card in place.
  markdown: optionalMarkdown,
  items: z
    .array(
      z.object({ title: z.string().nullish(), seller: z.string().nullish() }),
    )
    .max(500)
    .nullish(),
});
const aiOverviewSchema = z.object({
  type: z.literal("ai_overview"),
  markdown: optionalMarkdown,
  references: sourceList,
  items: z.array(aiOverviewElementSchema).max(500).nullish(),
});
const sourceSchema = z.object({
  url: z.string().max(16_384),
  title: z.string().max(10_000).transform(withoutNul).nullish(),
});

export interface AiCitation {
  url: string;
  domain: string;
  title: string | null;
  position: number;
}

export interface ParsedAiAnswer {
  /** Null when the engine gave no answer (or Google showed no AI Overview). */
  answerMarkdown: string | null;
  /** Plain prose for brand matching; empty without an answer. */
  answerText: string;
  citations: AiCitation[];
  collectedAt: string | null;
  /** Searches the engine ran; empty when it returned none. */
  fanOutQueries: { query: string; queryKey: string; position: number }[];
}

/**
 * Normalize one DataForSEO task result. No URL fetches or model calls: all
 * evidence comes from the captured result. Returns null for an unreadable
 * result.
 */
export function parseDataforseoAnswer(
  raw: unknown,
  engine: AiEngine,
): ParsedAiAnswer | null {
  if (raw === null)
    return {
      answerMarkdown: null,
      answerText: "",
      citations: [],
      collectedAt: null,
      fanOutQueries: [],
    };
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return null;
  const result = parsed.data;
  let markdown: string | null;
  let sources: unknown[];
  // An AI Mode answer comes back as an `ai_overview` item too.
  if (engine === "google_ai_overview" || engine === "google_ai_mode") {
    const overview = result.items
      ?.map((item) => aiOverviewSchema.safeParse(item))
      .find((item) => item.success)?.data;
    markdown = overview?.markdown
      ? withProductCards(overview.markdown, overview.items ?? [])
      : null;
    sources = [
      ...(overview?.references ?? []),
      ...(overview?.items ?? []).flatMap((item) => item.references ?? []),
      // A store or site the answer links to in its text is cited too, even
      // when Google lists no source for it.
      ...(markdown ? linkedPages(markdown) : []),
    ];
  } else {
    markdown = result.markdown ?? null;
    sources = result.sources ?? [];
  }
  if (markdown) markdown = withoutNul(markdown);
  const answerText = markdown ? markdownToText(markdown) : "";
  return {
    answerMarkdown: answerText.trim() ? markdown : null,
    answerText: answerText.trim() ? answerText : "",
    citations: citationsFrom(sources),
    collectedAt: dateOrNull(result.datetime),
    fanOutQueries: fanOutQueriesFrom(result.fan_out_queries ?? []),
  };
}

/**
 * Pages the answer links to in its text, leaving out images and Google's own
 * links: redirects that hide where they go, and Google Shopping pages.
 */
function linkedPages(markdown: string): { url: string }[] {
  return Array.from(
    markdown.matchAll(
      /(?<!!)\[(?:[^[\]]|\[[^\]]*\])*\]\((https?:\/\/[^)\s]+)\)/g,
    ),
    ([, url]) => ({ url }),
  ).filter(({ url }) => !/^https?:\/\/([a-z0-9-]+\.)*google\.com\//i.test(url));
}

/** A product card in a shopping element: `[![name](image)](product page)`. */
const PRODUCT_CARD = /\[!\[([^\]]*)\]\([^)\s]*\)\]\([^)\s]*\)\s*/g;

/**
 * Google AI Mode shows product cards, each with a product's name and a store.
 * DataForSEO leaves the cards out of the answer's markdown and keeps them in
 * the shopping element, whose markdown is the same text with each card in
 * place. This puts each card back as its name and store, which are text the
 * answer shows.
 */
function withProductCards(
  markdown: string,
  elements: z.infer<typeof aiOverviewElementSchema>[],
): string {
  for (const element of elements) {
    const cards = element.markdown;
    if (element.type !== "ai_overview_shopping" || !cards) continue;
    markdown = markdown.replace(cards.replace(PRODUCT_CARD, ""), () => {
      let card = 0;
      // The cards and the products are in the same order. A card's own name
      // is HTML-escaped, so the product's title is used when there is one.
      return cards.replace(PRODUCT_CARD, (_, name: string) => {
        const product = element.items?.[card++];
        const store = product?.seller ? ` · ${product.seller}` : "";
        return `**${product?.title ?? name}**${store}\n\n`;
      });
    });
  }
  return markdown;
}

/**
 * Normalize one live LLM Responses answer. The message sections hold the
 * answer, and their annotations hold the cited pages.
 */
export function parseLlmResponseAnswer(
  result: LlmResponseResult,
): ParsedAiAnswer {
  const sections = (result.items ?? [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.sections ?? []);
  const markdown = withoutNul(
    sections
      .map((section) => section.text ?? "")
      .filter(Boolean)
      .join("\n\n"),
  );
  const answerText = markdownToText(markdown);
  return {
    answerMarkdown: answerText.trim() ? markdown : null,
    answerText: answerText.trim() ? answerText : "",
    citations: citationsFrom(
      sections.flatMap((section) => section.annotations ?? []),
    ),
    collectedAt: null,
    fanOutQueries: fanOutQueriesFrom(result.fan_out_queries ?? []),
  };
}

/** Postgres text columns reject NUL, which scraped answers and titles can carry. */
function withoutNul(text: string): string {
  return text.replaceAll("\0", "");
}

const MAX_FAN_OUT_QUERIES = 20;
const MAX_FAN_OUT_QUERY_CHARS = 500;

/** Clean, de-duplicated searches in the order the engine listed them. */
function fanOutQueriesFrom(list: string[]): ParsedAiAnswer["fanOutQueries"] {
  const queries = new Map<string, ParsedAiAnswer["fanOutQueries"][number]>();
  for (const text of list) {
    if (queries.size === MAX_FAN_OUT_QUERIES) break;
    const query = withoutNul(text)
      .slice(0, MAX_FAN_OUT_QUERY_CHARS)
      // Half an emoji, left by the cut or by the provider, is not valid text.
      .replace(/\p{Surrogate}/gu, "")
      .trim();
    const queryKey = normalizeKeyword(query);
    if (!queryKey || queries.has(queryKey)) continue;
    queries.set(queryKey, { query, queryKey, position: queries.size + 1 });
  }
  return [...queries.values()];
}

function dateOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

/**
 * Plain answer prose for brand matching. Citation pills (`[1]`, `[example.com]`)
 * are evidence of a source, not a textual mention, so they are removed.
 */
export function markdownToText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)\s]*\)/g, "")
    .replace(
      /\[((?:[^[\]]|\[[^\]]*\])*)\]\((https?:\/\/[^)\s]+)\)/g,
      (_, label: string, url: string) =>
        citationPill(label, url) ? "" : label,
    )
    .replace(/\*\*|__|`/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*+-]\s+/gm, "$1");
}

function citationPill(label: string, url: string): boolean {
  const text = label
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase();
  if (/^\d+$/.test(text)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return text.replace(/^www\./, "") === host.replace(/^www\./, "");
  } catch {
    return false;
  }
}

/** Safe, de-duplicated cited URLs with tracking parameters removed. */
function citationsFrom(list: unknown[]): AiCitation[] {
  const citations = new Map<string, AiCitation>();
  for (const item of list) {
    const source = sourceSchema.safeParse(item);
    const resolved = source.success
      ? resolveGoogleRedirect(source.data.url)
      : null;
    const normalized = resolved ? normalizeCitationUrl(resolved) : null;
    if (!source.success || !normalized) continue;
    const existing = citations.get(normalized);
    if (existing) {
      existing.title ??= source.data.title ?? null;
      continue;
    }
    citations.set(normalized, {
      url: normalized,
      domain: new URL(normalized).hostname,
      title: source.data.title ?? null,
      position: citations.size + 1,
    });
  }
  return [...citations.values()];
}
