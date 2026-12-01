import { z } from "zod";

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
