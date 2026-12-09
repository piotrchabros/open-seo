import { chunk } from "remeda";
import {
  fetchCertificateExpiry,
  fetchLatestWordPressVersion,
  fetchPluginDirectoryInfo,
} from "@/server/features/website-audit/services/securityLookups";
import { readTextUpTo } from "@/server/lib/audit/html-response";
import { AppError } from "@/server/lib/errors";
import { normalizeAndValidateStartUrl } from "@/server/lib/audit/url-policy";
import { auditRequestHeaders } from "@/server/lib/audit/web-bot-auth";
import { publicFetch } from "@/server/lib/public-fetch";
import type {
  PluginStatus,
  WebsiteSecurity,
} from "@/types/schemas/websiteAuditSecurity";

// Passive checks: every request to the site is a GET a browser could make.
// No POST (XML-RPC is judged from its GET answer), no logins, and no file
// contents are stored or returned.

const SITE_TIMEOUT_MS = 10_000;
const HOME_REDIRECTS = 3;
const MAX_PLUGINS = 30;
// Pages besides the home page read for plugin assets: many plugins load only
// where they are used (a form on the contact page, a gallery on a product).
const MAX_EXTRA_PAGES = 5;
const SITE_CONCURRENCY = 5;
const MAX_BYTES = {
  home: 2 * 1024 * 1024,
  feed: 256 * 1024,
  readme: 16 * 1024,
  debugLog: 1024,
  xmlrpc: 4 * 1024,
  httpHome: 1024,
};

type Plugin = NonNullable<WebsiteSecurity["wordpress"]>["plugins"][number];
type SiteResponse = { status: number; headers: Headers; body: string };

const isRedirect = (status: number) => status >= 300 && status < 400;

function protocolOf(location: string, base: string): string | null {
  try {
    return new URL(location, base).protocol;
  } catch {
    return null;
  }
}

/** One GET to the site, never following redirects; a redirect has no body. */
async function fetchSite(url: string, maxBytes: number): Promise<SiteResponse> {
  const response = await publicFetch(url, {
    redirect: "manual",
    headers: await auditRequestHeaders(url, null),
    signal: AbortSignal.timeout(SITE_TIMEOUT_MS),
  });
  if (isRedirect(response.status)) {
    await response.body?.cancel();
    return { status: response.status, headers: response.headers, body: "" };
  }
  const body = await readTextUpTo(response, maxBytes);
  return { status: response.status, headers: response.headers, body };
}

/** Same as fetchSite, but a failed request is null instead of a throw. */
async function tryFetchSite(url: string, maxBytes: number) {
  return fetchSite(url, maxBytes).catch(() => null);
}

/** The home page, re-validating every redirect hop before following it. */
async function fetchHomePage(input: string) {
  let url = await normalizeAndValidateStartUrl(input);
  for (let hop = 0; hop <= HOME_REDIRECTS; hop++) {
    const response = await fetchSite(url, MAX_BYTES.home);
    const location = response.headers.get("location");
    if (!isRedirect(response.status) || !location) return { url, response };
    url = await normalizeAndValidateStartUrl(new URL(location, url).href);
  }
  throw new Error("The home page redirects too many times");
}

/** Numeric dot-segment compare: negative when a is older than b. */
function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The `<meta name="generator" content="WordPress x.y">` tag, if any. */
function generatorTag(html: string): { version: string | null } | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/name\s*=\s*["']?generator\b/i.test(tag)) continue;
    const match = /content\s*=\s*["']?WordPress\s*([\d.]*\d)?/i.exec(tag);
    if (match) return { version: match[1] ?? null };
  }
  return null;
}

function pluginSlugs(html: string): string[] {
  const slugs = new Set<string>();
  for (const match of html.matchAll(/\/wp-content\/plugins\/([\w-]+)\//gi)) {
    slugs.add(match[1].toLowerCase());
    if (slugs.size >= MAX_PLUGINS) break;
  }
  return [...slugs];
}

/** `ver=` on the plugin's own asset URLs in the home page. */
function assetVersion(html: string, slug: string): string | null {
  const pattern = new RegExp(
    `/wp-content/plugins/${slug}/[^"'\\s?]*\\?[^"'\\s]*?\\bver=(\\d[\\d.]*)`,
    "i",
  );
  return pattern.exec(html)?.[1] ?? null;
}

const looksLikePhpLog = (text: string) =>
  /PHP (Fatal error|Warning|Notice|Deprecated|Parse error)|^\[\d{2}-\w{3}-\d{4}/m.test(
    text,
  );

function pluginStatus(
  version: string | null,
  directory: Awaited<ReturnType<typeof fetchPluginDirectoryInfo>>,
): { status: PluginStatus; latestVersion: string | null } {
  if (!directory) return { status: "unknown", latestVersion: null };
  if (directory.status !== "listed") {
    return { status: directory.status, latestVersion: null };
  }
  const latestVersion = directory.version;
  if (!version) return { status: "unknown", latestVersion };
  return {
    status:
      compareVersions(version, latestVersion) < 0 ? "outdated" : "current",
    latestVersion,
  };
}

async function probePlugin(
  origin: string,
  html: string,
  slug: string,
): Promise<Plugin> {
  const [readme, directory] = await Promise.all([
    tryFetchSite(
      new URL(`/wp-content/plugins/${slug}/readme.txt`, origin).href,
      MAX_BYTES.readme,
    ),
    fetchPluginDirectoryInfo(slug).catch(() => null),
  ]);
  const stableTag =
    readme?.status === 200
      ? (/^\s*Stable tag:\s*(\d[\d.]*)/im.exec(readme.body)?.[1] ?? null)
      : null;
  const version = stableTag ?? assetVersion(html, slug);
  return { slug, version, ...pluginStatus(version, directory) };
}

async function probePlugins(origin: string, html: string): Promise<Plugin[]> {
  const plugins: Plugin[] = [];
  for (const batch of chunk(pluginSlugs(html), SITE_CONCURRENCY)) {
    plugins.push(
      ...(await Promise.all(
        batch.map((slug) => probePlugin(origin, html, slug)),
      )),
    );
  }
  return plugins;
}

/** The home page plus up to MAX_EXTRA_PAGES same-origin pages, as one text. */
async function pagesHtml(
  origin: string,
  home: SiteResponse,
  pageUrls: string[],
): Promise<string> {
  const extra = [
    ...new Set(
      pageUrls.filter((url) => {
        try {
          const parsed = new URL(url);
          return parsed.origin === origin && parsed.pathname !== "/";
        } catch {
          return false;
        }
      }),
    ),
  ].slice(0, MAX_EXTRA_PAGES);
  const pages = await Promise.all(
    extra.map((url) => tryFetchSite(url, MAX_BYTES.home)),
  );
  return [
    home.body,
    ...pages.map((page) => (page?.status === 200 ? page.body : "")),
  ].join("\n");
}

async function probeWordPress(
  origin: string,
  home: SiteResponse,
  pageUrls: string[],
): Promise<NonNullable<WebsiteSecurity["wordpress"]>> {
  const at = (path: string) => new URL(path, origin).href;
  const [feed, xmlrpc, debugLog, latestVersion] = await Promise.all([
    tryFetchSite(at("/feed/"), MAX_BYTES.feed),
    tryFetchSite(at("/xmlrpc.php"), MAX_BYTES.xmlrpc),
    tryFetchSite(at("/wp-content/debug.log"), MAX_BYTES.debugLog),
    fetchLatestWordPressVersion().catch(() => null),
  ]);
  // Pages and plugin readmes start after the path probes, so the site sees
  // about SITE_CONCURRENCY requests at a time.
  const plugins = await probePlugins(
    origin,
    await pagesHtml(origin, home, pageUrls),
  );

  const feedVersion =
    feed?.status === 200
      ? (/wordpress\.org\/\?v=(\d[\d.]*)/i.exec(feed.body)?.[1] ?? null)
      : null;
  const versionOnSite = generatorTag(home.body)?.version ?? feedVersion;

  const pingback =
    home.headers.has("x-pingback") ||
    /<link\b[^>]*rel\s*=\s*["']?pingback/i.test(home.body);
  const xmlrpcEnabled = pingback
    ? true
    : xmlrpc &&
      xmlrpc.status === 405 &&
      xmlrpc.body.includes("XML-RPC server accepts POST requests only");

  return {
    versionOnSite,
    versionExposed: versionOnSite !== null,
    latestVersion,
    plugins,
    outdatedPlugins: plugins.filter((p) => p.status === "outdated").length,
    closedPlugins: plugins.filter((p) => p.status === "closed").length,
    xmlrpcEnabled,
    debugLogExposed:
      debugLog && debugLog.status === 200 && looksLikePhpLog(debugLog.body),
  };
}

const isWordPress = (html: string) =>
  /\/wp-(content|includes)\//i.test(html) || generatorTag(html) !== null;

/**
 * HTTPS, the certificate (from public CT logs) and, on WordPress sites, the
 * public version, plugin and file-exposure signals. Throws only when the home
 * page is blocked or unreachable.
 */
export async function probeSiteSecurity(
  url: string,
  pageUrls: string[] = [],
): Promise<WebsiteSecurity> {
  // A site with no working HTTPS is a finding, not a failure: retry the home
  // page over HTTP so the rest of the checks still run.
  const home = await fetchHomePage(url).catch(async (error: unknown) => {
    if (error instanceof AppError) throw error;
    const start = new URL(await normalizeAndValidateStartUrl(url));
    if (start.protocol !== "https:") throw error;
    start.protocol = "http:";
    return fetchHomePage(start.href);
  });
  const final = new URL(home.url);
  const host = final.hostname;

  const [httpHome, certificate, wordpress] = await Promise.all([
    tryFetchSite(`http://${host}/`, MAX_BYTES.httpHome),
    fetchCertificateExpiry(host).then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({
        value: null,
        error: error instanceof Error ? error.message : "Lookup failed",
      }),
    ),
    isWordPress(home.response.body)
      ? probeWordPress(final.origin, home.response, pageUrls)
      : null,
  ]);

  const httpLocation = httpHome?.headers.get("location");
  return {
    host,
    https: {
      served: final.protocol === "https:",
      httpRedirectsToHttps: httpHome
        ? isRedirect(httpHome.status) &&
          !!httpLocation &&
          protocolOf(httpLocation, `http://${host}/`) === "https:"
        : null,
    },
    certificate: certificate.value,
    certificateError: certificate.error,
    wordpress,
  };
}
