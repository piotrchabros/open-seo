import { sortBy } from "remeda";
import { z } from "zod";

// Fixed provider hosts used by the website audit's security checks. They are
// not user-derived, so they skip SSRF screening; responses are provider data
// and go through Zod.

const LOOKUP_TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const coreVersionSchema = z.object({
  offers: z.array(z.object({ current: z.string() })),
});

const pluginInfoSchema = z.object({
  version: z.string().optional(),
  error: z.string().optional(),
  closed: z.boolean().optional(),
});

const issuanceSchema = z.array(
  z.object({
    dns_names: z.array(z.string()),
    not_before: z.string(),
    not_after: z.string(),
  }),
);

async function getJson(url: string): Promise<{ ok: boolean; body: unknown }> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  const body: unknown = await response.json().catch(() => null);
  return { ok: response.ok, body };
}

/** Latest WordPress core release, from the WordPress.org version check. */
export async function fetchLatestWordPressVersion(): Promise<string | null> {
  const { ok, body } = await getJson(
    "https://api.wordpress.org/core/version-check/1.7/",
  );
  if (!ok) throw new Error("WordPress.org version check failed");
  return coreVersionSchema.parse(body).offers[0]?.current ?? null;
}

/**
 * A plugin's WordPress.org directory entry. "Plugin not found." means it was
 * never in the directory (premium plugins, for one), which is not the same as
 * closed. Null when the answer is neither.
 */
export async function fetchPluginDirectoryInfo(
  slug: string,
): Promise<
  | { status: "listed"; version: string }
  | { status: "closed" }
  | { status: "not_in_directory" }
  | null
> {
  const url = new URL("https://api.wordpress.org/plugins/info/1.2/");
  url.searchParams.set("action", "plugin_information");
  url.searchParams.set("request[slug]", slug);
  // Closed and unknown plugins answer 404 with a JSON body, so the body
  // decides, not the status.
  const parsed = pluginInfoSchema.safeParse(
    (await getJson(url.toString())).body,
  );
  if (!parsed.success) return null;
  if (parsed.data.closed || parsed.data.error === "closed") {
    return { status: "closed" };
  }
  if (parsed.data.error === "Plugin not found.") {
    return { status: "not_in_directory" };
  }
  if (parsed.data.version) {
    return { status: "listed", version: parsed.data.version };
  }
  return null;
}

/** Whether a certificate name (exact or `*.` wildcard) covers `host`. */
function nameCovers(name: string, host: string): boolean {
  const lower = name.toLowerCase();
  if (lower === host) return true;
  if (!lower.startsWith("*.")) return false;
  const suffix = lower.slice(1);
  return host.endsWith(suffix) && !host.slice(0, -suffix.length).includes(".");
}

/**
 * Expiry of the newest unexpired certificate for `host` in public Certificate
 * Transparency logs (Cert Spotter). Workers cannot read the certificate a
 * server presents, so this is the closest public signal; the server may use
 * another certificate. Null when the logs hold none; throws when the lookup
 * fails so the caller can report why.
 */
export async function fetchCertificateExpiry(
  host: string,
): Promise<{ notAfter: string; daysLeft: number } | null> {
  const url = new URL("https://api.certspotter.com/v1/issuances");
  url.searchParams.set("domain", host);
  url.searchParams.set("match_wildcards", "true");
  url.searchParams.set("expand", "dns_names");
  const { ok, body } = await getJson(url.toString());
  if (!ok) throw new Error("Certificate Transparency lookup failed");

  const now = Date.now();
  const covering = issuanceSchema
    .parse(body)
    .filter(
      (cert) =>
        Date.parse(cert.not_after) > now &&
        cert.dns_names.some((name) => nameCovers(name, host)),
    );
  const latest = sortBy(covering, [
    (cert) => Date.parse(cert.not_before),
    "desc",
  ])[0];
  if (!latest) return null;

  return {
    notAfter: latest.not_after,
    daysLeft: Math.floor((Date.parse(latest.not_after) - now) / DAY_MS),
  };
}
