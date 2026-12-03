// The only place that builds an action's `dedupe_key`. A key names the problem
// and its target, never the source, so two sources of one problem share it.
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import {
  SCHEMA_GENERATABLE_TYPES,
  type SchemaGeneratableType,
} from "@/types/schemas/schemaMarkup";

/**
 * Host without `www` (port kept), path without a trailing slash, then the
 * query. Scheme and hash are dropped; tracking params are stripped by
 * `normalizeUrl`. Redirect and canonical mapping is the caller's job.
 */
export function actionUrlKey(url: string): string | null {
  const normalized = normalizeUrl(url);
  if (!normalized) return null;
  const parsed = new URL(normalized);
  const host = parsed.host.replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/+$/, "");
  return `${host}${path}${parsed.search}`;
}

export const actionKeyContentPrompt = (promptId: string) =>
  `content:prompt:${promptId}`;

export const actionKeyContentItem = (itemId: string) =>
  `content:item:${itemId}`;

export const actionKeyContentTopic = (topicId: string) =>
  `content:topic:${topicId}`;

export const actionKeyOptimize = (urlKey: string | null, itemId: string) =>
  urlKey ? `optimize:page:${urlKey}` : `optimize:item:${itemId}`;

export const actionKeyIndexing = (urlKey: string | null, itemId: string) =>
  urlKey ? `indexing:page:${urlKey}` : `indexing:item:${itemId}`;

export const actionKeySponsor = (promptId: string) =>
  `other:sponsor:${promptId}`;

export const actionKeySchema = (
  schemaType: string,
  urlKey: string | null,
  domain: string,
) => `schema:${schemaType}:${urlKey ?? `site:${domain}`}`;

/** The type in an `actionKeySchema` key; null for any other key. */
export function schemaTypeOfKey(
  dedupeKey: string,
): SchemaGeneratableType | null {
  const [kind, schemaType] = dedupeKey.split(":");
  if (kind !== "schema") return null;
  return SCHEMA_GENERATABLE_TYPES.find((t) => t === schemaType) ?? null;
}

export const actionKeyTechnical = (issueType: string, host: string) =>
  `technical:${issueType}:${host}`;

export const actionKeyOutreach = (urlKey: string) => `outreach:${urlKey}`;

export const actionKeyFacts = (promptId: string, conflictsWith: string) =>
  `facts:${promptId}:${conflictsWith}`;

export const actionKeyUser = (id: string) => `user:${id}`;

export const actionKeySetup = (integration: string) => `setup:${integration}`;
