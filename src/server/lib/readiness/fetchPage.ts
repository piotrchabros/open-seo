import { classifyFetch } from "@/server/lib/audit/classify-fetch";
import { MAX_HTML_BYTES, readTextUpTo } from "@/server/lib/audit/html-response";
import {
  isCrawlableUrl,
  normalizeAndValidateStartUrl,
} from "@/server/lib/audit/url-policy";
import { auditRequestHeaders } from "@/server/lib/audit/web-bot-auth";
import { AppError } from "@/server/lib/errors";
import { publicFetch } from "@/server/lib/public-fetch";

type ReadinessPage =
  | {
      ok: true;
      finalUrl: string;
      status: number;
      html: string;
      xRobotsTag: string | null;
      linkHeader: string | null;
    }
  | {
      ok: false;
      error: string;
      /** Null unless the page itself answered, with an error or a non-HTML file. */
      status: number | null;
    };

const MAX_REDIRECT_HOPS = 5;
const PAGE_TIMEOUT_MS = 15_000;
const ROBOTS_TIMEOUT_MS = 10_000;
const MAX_ROBOTS_BYTES = 500 * 1024;
export const BLOCKED_HOST_ERROR =
  "The address points to a private or blocked host.";

/** Normalized URL, or the reason it can never be fetched (private/blocked host). Other invalid input still throws. */
export async function validatePageUrl(
  raw: string,
): Promise<{ url: string; error: string | null }> {
  try {
    return { url: await normalizeAndValidateStartUrl(raw), error: null };
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "CRAWL_TARGET_BLOCKED") {
      throw error;
    }
    const trimmed = raw.trim();
    const parsed = new URL(
      /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    parsed.hash = "";
    return { url: parsed.toString(), error: BLOCKED_HOST_ERROR };
  }
}

function redirectTarget(response: Response, current: string): string | null {
  if (response.status < 300 || response.status >= 400) return null;
  const location = response.headers.get("location");
  if (!location) return null;
  try {
    return new URL(location, current).toString();
  } catch {
    return null;
  }
}

/**
 * Fetch one page for a readiness check. Redirects are followed by hand so
 * every hop re-runs the start-URL SSRF validation before it is requested.
 */
export async function fetchReadinessPage(url: string): Promise<ReadinessPage> {
  let current: string;
  try {
    current = await normalizeAndValidateStartUrl(url);
  } catch {
    return { ok: false, error: BLOCKED_HOST_ERROR, status: null };
  }

  try {
    for (let hop = 0; ; hop++) {
      const response = await publicFetch(current, {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          ...(await auditRequestHeaders(current, null)),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      });

      const next = redirectTarget(response, current);
      if (next) {
        await response.body?.cancel();
        if (hop >= MAX_REDIRECT_HOPS) {
          return { ok: false, error: "Too many redirects.", status: null };
        }
        if (!isCrawlableUrl(next)) {
          return { ok: false, error: BLOCKED_HOST_ERROR, status: null };
        }
        try {
          current = await normalizeAndValidateStartUrl(next);
        } catch {
          return { ok: false, error: BLOCKED_HOST_ERROR, status: null };
        }
        continue;
      }

      const isHtml = (response.headers.get("content-type") ?? "").includes(
        "text/html",
      );
      const html = isHtml ? await readTextUpTo(response, MAX_HTML_BYTES) : "";
      if (!isHtml) await response.body?.cancel();

      const fetchClass = classifyFetch(
        response.status,
        Boolean(response.headers.get("cf-mitigated")),
        html.slice(0, 4_000),
      );
      if (fetchClass === "blocked") {
        return {
          ok: false,
          error: "The site blocked the request (bot protection).",
          status: null,
        };
      }
      if (fetchClass === "rate_limited") {
        return {
          ok: false,
          error: "The site rate-limited the request.",
          status: null,
        };
      }
      if (response.status >= 400) {
        return {
          ok: false,
          error: `The page returned HTTP ${response.status}.`,
          status: response.status,
        };
      }
      if (!isHtml) {
        return {
          ok: false,
          error: "The URL is not an HTML page.",
          status: response.status,
        };
      }

      return {
        ok: true,
        finalUrl: current,
        status: response.status,
        html,
        xRobotsTag: response.headers.get("x-robots-tag"),
        linkHeader: response.headers.get("link"),
      };
    }
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      return {
        ok: false,
        error: "The page took too long to respond.",
        status: null,
      };
    }
    return { ok: false, error: "Could not connect to the page.", status: null };
  }
}

/** The origin's robots.txt, or null when it is missing or unreachable. */
export async function fetchRobotsTxt(origin: string): Promise<string | null> {
  let current = `${origin}/robots.txt`;
  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      if (!isCrawlableUrl(current)) return null;
      const response = await publicFetch(current, {
        headers: await auditRequestHeaders(current, null),
        redirect: "manual",
        signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS),
      });

      const next = redirectTarget(response, current);
      if (next) {
        await response.body?.cancel();
        // Each hop is revalidated with a DNS check, as the start URL was.
        if (!isCrawlableUrl(next)) return null;
        current = await normalizeAndValidateStartUrl(next);
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      return await readTextUpTo(response, MAX_ROBOTS_BYTES);
    }
    return null;
  } catch {
    return null;
  }
}
