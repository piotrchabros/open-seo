/**
 * Validate a URL string against an http(s) scheme allow-list. The one check
 * for every external URL the app renders as `<a href>` or exports as a link.
 *
 * The URLs come from DataForSEO (mostly safe but still external), Search
 * Console, or LLM responses (untrusted — a crafted prompt can coax a model
 * into emitting `javascript:`/`data:` payloads). Without this filter, those
 * links are clickable from inside an authenticated session.
 *
 * Returns the URL string unchanged if its protocol is `http:` or `https:`,
 * otherwise null. Callers should drop null entries before rendering.
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // Reject `user:pass@host` — the hostname the user sees in link text may
    // differ from where the browser authenticates.
    if (url.username || url.password) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * The form ai_sources stores: http(s) only, no fragment, and no tracking
 * parameters (utm_*, gclid, fbclid, msclkid). Returns null for anything
 * `safeHttpUrl` rejects.
 */
export function normalizeCitationUrl(
  value: string | null | undefined,
): string | null {
  const safe = safeHttpUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  url.hash = "";
  // Snapshot keys before deleting: the URLSearchParams iterator is live.
  for (const key of Array.from(url.searchParams.keys()))
    if (
      /^utm_/i.test(key) ||
      ["gclid", "fbclid", "msclkid"].includes(key.toLowerCase())
    )
      url.searchParams.delete(key);
  return url.toString();
}

/**
 * Extract the bare hostname (without leading `www.`) from a URL string,
 * returning null if the URL is invalid or uses a non-http(s) scheme.
 */
export function safeHostname(value: string | null | undefined): string | null {
  const url = safeHttpUrl(value);
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
