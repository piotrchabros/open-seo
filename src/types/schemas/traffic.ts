import { z } from "zod";
import { AI_BOTS } from "@/shared/ai-bots";
import { TRAFFIC_METHODS } from "@/shared/traffic";

const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const botId = z.string().refine((id) => AI_BOTS.some((b) => b.id === id));

export const trafficProjectSchema = z.object({ projectId: z.string().min(1) });

export const trafficConnectSchema = trafficProjectSchema.extend({
  method: z.enum(TRAFFIC_METHODS),
});

export const trafficViewSchema = trafficProjectSchema
  .extend({
    from: day,
    to: day,
    bots: z.array(botId).max(50).optional(),
    statusClass: z
      .union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)])
      .optional(),
    cursor: z.string().max(200).optional(),
  })
  .refine(
    ({ from, to }) => {
      const span = (Date.parse(to) - Date.parse(from)) / DAY_MS;
      return span >= 0 && span <= MAX_RANGE_DAYS;
    },
    { message: "from must not be after to, and the range is at most 366 days" },
  );

export const TRAFFIC_RANGES = ["7d", "30d", "90d"] as const;

// Route search params; bad values fall back to the defaults instead of erroring.
export const trafficSearchSchema = z.object({
  range: z.enum(TRAFFIC_RANGES).optional().catch(undefined),
  bot: botId.optional().catch(undefined),
});

export const syncSitemapSchema = trafficProjectSchema.extend({
  sitemapUrl: z.string().max(2048).optional(),
});

export const sitemapCoverageSchema = trafficProjectSchema.extend({
  status: z.enum(["recent", "stale", "never"]).optional(),
  bot: botId.optional(),
  period: z.enum(["7d", "30d", "90d", "all"]).optional(),
  q: z.string().max(200).optional(),
});

// Cloudflare Logpush HTTP-requests line; extra fields are ignored.
export const logpushLineSchema = z.looseObject({
  EdgeStartTimestamp: z.union([z.string(), z.number()]),
  ClientRequestUserAgent: z.string().default(""),
  ClientIP: z.string().max(64).default(""),
  ClientRequestPath: z.string(),
  EdgeResponseStatus: z.number().int(),
  OriginResponseDurationMs: z.number().nullish(),
  ClientRequestHost: z.string(),
  EdgeResponseHeaders: z
    .looseObject({ location: z.string().optional() })
    .nullish(),
  ResponseHeaders: z.looseObject({ location: z.string().optional() }).nullish(),
});

// The envelope is checked apart from its events so the event-count cap can
// reject with 413 before any per-event validation runs.
export const snippetEnvelopeSchema = z.object({ events: z.array(z.unknown()) });

export const snippetEventSchema = z.object({
  ts: z.union([z.string(), z.number()]),
  ua: z.string(),
  ip: z.string().max(64).default(""),
  host: z.string(),
  path: z.string(),
  status: z.number().int(),
  redirect: z.string().nullish(),
  ms: z.number().nullish(),
});

export type TrafficViewInput = z.infer<typeof trafficViewSchema>;
export type TrafficSearch = z.infer<typeof trafficSearchSchema>;
export type SitemapCoverageInput = z.infer<typeof sitemapCoverageSchema>;
