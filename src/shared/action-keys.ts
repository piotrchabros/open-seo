// The only place that builds an action's `dedupe_key`. A key names the problem
// and its target, never the source, so two sources of one problem share it.
import { normalizeUrl } from "@/server/lib/audit/url-utils";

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

export const actionKeyTechnical = (issueType: string, host: string) =>
  `technical:${issueType}:${host}`;
