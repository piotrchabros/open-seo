import { z } from "zod";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import type { CruxMetrics } from "@/types/schemas/websiteAudit";

// Fixed Google host, so it is fetched directly rather than through publicFetch.
const CRUX_ENDPOINT =
  "https://chromeuxreport.googleapis.com/v1/records:queryRecord";
const CRUX_TIMEOUT_MS = 10_000;

type FieldPair = { mobile: CruxMetrics; desktop: CruxMetrics };

const p75Schema = z.object({
  percentiles: z.object({ p75: z.union([z.number(), z.string()]) }),
});
const cruxResponseSchema = z.object({
  record: z.object({
    metrics: z.object({
      largest_contentful_paint: p75Schema.optional(),
      interaction_to_next_paint: p75Schema.optional(),
      cumulative_layout_shift: p75Schema.optional(),
      first_contentful_paint: p75Schema.optional(),
      experimental_time_to_first_byte: p75Schema.optional(),
    }),
  }),
});

const EMPTY: Omit<CruxMetrics, "status"> = {
  lcpMs: null,
  inpMs: null,
  cls: null,
  fcpMs: null,
  ttfbMs: null,
};

function p75(metric: z.infer<typeof p75Schema> | undefined): number | null {
  if (!metric) return null;
  // CLS p75 arrives as a string.
  const value = Number(metric.percentiles.p75);
  return Number.isFinite(value) ? value : null;
}

async function queryRecord(
  key: string,
  target: { origin: string } | { url: string },
  formFactor: "PHONE" | "DESKTOP",
): Promise<CruxMetrics> {
  try {
    const response = await fetch(`${CRUX_ENDPOINT}?key=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...target, formFactor }),
      signal: AbortSignal.timeout(CRUX_TIMEOUT_MS),
    });
    if (response.status === 404) return { status: "no_data", ...EMPTY };
    if (!response.ok) return { status: "error", ...EMPTY };
    const { metrics } = cruxResponseSchema.parse(await response.json()).record;
    return {
      status: "ok",
      lcpMs: p75(metrics.largest_contentful_paint),
      inpMs: p75(metrics.interaction_to_next_paint),
      cls: p75(metrics.cumulative_layout_shift),
      fcpMs: p75(metrics.first_contentful_paint),
      ttfbMs: p75(metrics.experimental_time_to_first_byte),
    };
  } catch {
    // Never log: the request URL carries the key.
    return { status: "error", ...EMPTY };
  }
}

async function queryBoth(
  key: string,
  target: { origin: string } | { url: string },
): Promise<FieldPair> {
  const [mobile, desktop] = await Promise.all([
    queryRecord(key, target, "PHONE"),
    queryRecord(key, target, "DESKTOP"),
  ]);
  return { mobile, desktop };
}

/** Real-user Core Web Vitals for an origin and URLs; `configured: false` without CRUX_API_KEY. */
export async function fetchFieldData(input: {
  origin: string;
  urls: string[];
}): Promise<{
  configured: boolean;
  origin: FieldPair | null;
  byUrl: Map<string, FieldPair>;
}> {
  const key = await getOptionalEnvValue("CRUX_API_KEY");
  if (!key) return { configured: false, origin: null, byUrl: new Map() };
  const urls = [...new Set(input.urls)];
  const [origin, pairs] = await Promise.all([
    queryBoth(key, { origin: input.origin }),
    Promise.all(urls.map((url) => queryBoth(key, { url }))),
  ]);
  return {
    configured: true,
    origin,
    byUrl: new Map(urls.map((url, i) => [url, pairs[i]])),
  };
}
