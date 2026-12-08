import { z } from "zod";
import type { Collector, CollectorResult } from "./types";

// Days until the site's certificate expires, from Certificate Transparency
// logs (crt.sh). CT lists every certificate issued for the host, so the
// newest one valid now stands in for the deployed one: a site still serving
// an older certificate is not detected. Free; one fixed provider URL.

const CRT_SH_URL = "https://crt.sh/";
const TIMEOUT_MS = 20_000;
const DAY_MS = 86_400_000;

const entrySchema = z.object({
  name_value: z.string(),
  not_before: z.string(),
  not_after: z.string(),
});

// crt.sh timestamps are UTC without a zone suffix.
const utc = (value: string) =>
  Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);

function covers(names: string, host: string) {
  return names.split("\n").some((raw) => {
    const name = raw.trim().toLowerCase();
    if (name === host) return true;
    if (!name.startsWith("*.")) return false;
    const parent = name.slice(2);
    return (
      host.endsWith(`.${parent}`) &&
      !host.slice(0, -parent.length - 1).includes(".")
    );
  });
}

const failed = (errorMessage: string): CollectorResult => ({
  snapshots: [],
  quality: "failed",
  costs: [],
  errorMessage,
});

export const collectSsl: Collector = async (ctx) => {
  const host = ctx.domain
    ?.replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!host) return failed("The project has no domain.");

  const url = new URL(CRT_SH_URL);
  url.searchParams.set("q", host);
  url.searchParams.set("output", "json");
  // Only certificates still valid matter; a long-lived domain has thousands
  // of expired ones that would make the response slow and large.
  url.searchParams.set("exclude", "expired");
  let entries: z.infer<typeof entrySchema>[];
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return failed(`crt.sh answered ${response.status}.`);
    const parsed = z.array(entrySchema).safeParse(await response.json());
    if (!parsed.success)
      return failed("crt.sh returned an unexpected response.");
    entries = parsed.data;
  } catch (error) {
    return failed(
      `crt.sh lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const now = Date.parse(ctx.startedAt);
  const newest = entries
    .filter((e) => covers(e.name_value, host))
    .filter((e) => utc(e.not_before) <= now && utc(e.not_after) > now)
    .map((e) => utc(e.not_after))
    .reduce<number | null>(
      (best, at) => (best === null || at > best ? at : best),
      null,
    );
  if (newest === null)
    return failed("No valid certificate found for the host.");

  return {
    snapshots: [
      {
        metric: "ssl_days_left",
        scopeType: "project",
        scopeKey: "project",
        assetId: null,
        textValue: null,
        periodStart: null,
        periodEnd: null,
        value: Math.floor((newest - now) / DAY_MS),
        previousValue: null,
        sampleSize: null,
        source: "ct_log",
        dataQuality: "complete",
      },
    ],
    quality: "complete",
    costs: [],
  };
};
