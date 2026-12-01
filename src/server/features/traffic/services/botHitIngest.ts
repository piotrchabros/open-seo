import { env } from "cloudflare:workers";
import { createBotVerifier } from "@/server/lib/bot-verification";
import { sha256Hex } from "@/server/lib/audit/ids";
import { matchBot } from "@/shared/ai-bots";
import {
  logpushLineSchema,
  snippetEnvelopeSchema,
  snippetEventSchema,
} from "@/types/schemas/traffic";
import {
  TrafficRepository,
  type BotHitDailyDelta,
  type BotHitInsert,
} from "../repositories/TrafficRepository";

const TOKEN_PATTERN = /^Bearer (osb_[A-Za-z0-9_-]{43})$/;
const MAX_BODY_BYTES = 1_000_000;
const MAX_EVENTS = 5_000;
const DAY_MS = 86_400_000;
const MAX_AGE_MS = 30 * DAY_MS;
const MAX_PATH_LENGTH = 1024;
const MAX_REDIRECT_LENGTH = 2048;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const IDEMPOTENCY_TTL_SECONDS = 86_400;

// One request as either source reports it. `ip` is only ever handed to the
// bot verifier; it never reaches the repository.
type RawEvent = {
  ts: string | number;
  ua: string;
  ip: string;
  host: string;
  path: string;
  status: number;
  redirect?: string | null;
  ms?: number | null;
};

type ParsedBody =
  | { kind: "logpush_validation" }
  | { kind: "events"; events: RawEvent[]; ignored: number }
  | { kind: "error"; status: 400 | 413 };

function emptyResponse(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Reads a stream into memory, or returns null once it passes `cap` bytes. */
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  cap: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The body as text, with gzip (Logpush) undone under the same cap. */
async function readBodyText(
  request: Request,
): Promise<string | { status: 400 | 413 }> {
  if (!request.body) return { status: 400 };
  const bytes = await readCapped(request.body, MAX_BODY_BYTES);
  if (!bytes) return { status: 413 };
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return new TextDecoder().decode(bytes);
  }
  try {
    const inflated = await readCapped(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
      MAX_BODY_BYTES,
    );
    if (!inflated) return { status: 413 };
    return new TextDecoder().decode(inflated);
  } catch {
    return { status: 400 };
  }
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseBody(text: string): ParsedBody {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "error", status: 400 };

  const whole = tryParseJson(trimmed);
  if (typeof whole === "object" && whole !== null && !Array.isArray(whole)) {
    // Cloudflare checks an HTTP destination by uploading a gzipped
    // {"content":"tests"} file; there is no ownership challenge to answer.
    const keys = Object.keys(whole);
    if (keys.length === 1 && "content" in whole && whole.content === "tests") {
      return { kind: "logpush_validation" };
    }
    if ("events" in whole) {
      const envelope = snippetEnvelopeSchema.safeParse(whole);
      if (!envelope.success) return { kind: "error", status: 400 };
      if (envelope.data.events.length > MAX_EVENTS) {
        return { kind: "error", status: 413 };
      }
      const events: RawEvent[] = [];
      let ignored = 0;
      for (const item of envelope.data.events) {
        const event = snippetEventSchema.safeParse(item);
        if (event.success) events.push(event.data);
        else ignored++;
      }
      return { kind: "events", events, ignored };
    }
  }

  // Otherwise the body is Logpush NDJSON, one request per line.
  const lines = trimmed.split("\n").filter((line) => line.trim() !== "");
  if (lines.length > MAX_EVENTS) return { kind: "error", status: 413 };
  const events: RawEvent[] = [];
  let ignored = 0;
  for (const line of lines) {
    const json = tryParseJson(line);
    if (json === undefined) return { kind: "error", status: 400 };
    const parsed = logpushLineSchema.safeParse(json);
    if (!parsed.success) {
      ignored++;
      continue;
    }
    const entry = parsed.data;
    events.push({
      ts: entry.EdgeStartTimestamp,
      ua: entry.ClientRequestUserAgent,
      ip: entry.ClientIP,
      host: entry.ClientRequestHost,
      path: entry.ClientRequestPath,
      status: entry.EdgeResponseStatus,
      redirect:
        entry.EdgeResponseHeaders?.location ?? entry.ResponseHeaders?.location,
      ms: entry.OriginResponseDurationMs,
    });
  }
  return { kind: "events", events, ignored };
}

/** Epoch milliseconds from an RFC 3339 string or a unix seconds/ms/ns number. */
function toEpochMs(ts: string | number): number {
  if (typeof ts === "string") return Date.parse(ts);
  if (ts >= 1e15) return ts / 1e6;
  if (ts >= 1e11) return ts;
  return ts * 1000;
}

function normalizeHost(host: string) {
  return host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

function normalizePath(path: string) {
  const bare = path.split(/[?#]/, 1)[0];
  return (bare.startsWith("/") ? bare : `/${bare}`).slice(0, MAX_PATH_LENGTH);
}

/**
 * Takes the bot hits a site's Cloudflare Logpush job or OpenSEO snippet posts,
 * keeps those from catalog bots on the project's domain, and stores them
 * without the client IP. Anyone can reach this route, so the token's shape is
 * checked before any lookup and the body is capped before it is parsed.
 */
export async function ingestBotHits(
  request: Request,
  limiter: RateLimit | undefined,
): Promise<Response> {
  const token = TOKEN_PATTERN.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!token) return emptyResponse(401);
  const tokenHash = await sha256Hex(token);

  if (
    limiter &&
    !(await limiter.limit({ key: `bot-hits:${tokenHash.slice(0, 32)}` }))
      .success
  ) {
    return emptyResponse(429);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return emptyResponse(413);
  }

  const site = await TrafficRepository.getSiteByTokenHash(tokenHash);
  if (!site) return emptyResponse(401);

  // KV is eventually consistent, so concurrent duplicates can both get
  // through; this guards retries of a batch that already landed.
  const keyHeader = request.headers.get("idempotency-key") ?? "";
  const idemKey = IDEMPOTENCY_KEY_PATTERN.test(keyHeader)
    ? `bot-hits-idem:${site.id}:${keyHeader}`
    : null;
  if (idemKey && (await env.KV.get(idemKey))) {
    return Response.json(
      { accepted: 0, ignored: 0 },
      { status: 202, headers: { "Cache-Control": "no-store" } },
    );
  }

  const text = await readBodyText(request);
  if (typeof text !== "string") return emptyResponse(text.status);
  const body = parseBody(text);
  if (body.kind === "error") return emptyResponse(body.status);
  if (body.kind === "logpush_validation") return emptyResponse(200);

  const now = Date.now();
  const domain = site.domain;
  let ignored = body.ignored;
  const candidates: {
    event: RawEvent;
    bot: NonNullable<ReturnType<typeof matchBot>>;
    epochMs: number;
    path: string;
  }[] = [];
  for (const event of body.events) {
    const epochMs = toEpochMs(event.ts);
    const host = normalizeHost(event.host);
    const bot = matchBot(event.ua);
    if (
      !Number.isFinite(epochMs) ||
      epochMs < now - MAX_AGE_MS ||
      epochMs > now + DAY_MS ||
      event.status < 200 ||
      event.status > 599 ||
      !domain ||
      !(host === domain || host.endsWith(`.${domain}`)) ||
      !bot
    ) {
      ignored++;
      continue;
    }
    candidates.push({ event, bot, epochMs, path: normalizePath(event.path) });
  }

  const verify = createBotVerifier();
  const hits: BotHitInsert[] = await Promise.all(
    candidates.map(async ({ event, bot, epochMs, path }) => ({
      botId: bot.id,
      verified: await verify(bot, event.ip),
      ts: new Date(epochMs).toISOString(),
      path,
      status: event.status,
      redirectTo: event.redirect?.slice(0, MAX_REDIRECT_LENGTH) ?? null,
      responseMs: event.ms == null ? null : Math.round(event.ms),
    })),
  );

  const rollups = new Map<string, BotHitDailyDelta>();
  for (const hit of hits) {
    const day = hit.ts.slice(0, 10);
    const statusClass = Math.floor(hit.status / 100);
    const key = `${day}|${hit.botId}|${hit.verified}|${statusClass}|${hit.path}`;
    const rollup = rollups.get(key) ?? {
      day,
      botId: hit.botId,
      verified: hit.verified,
      path: hit.path,
      statusClass,
      hits: 0,
      totalMs: 0,
      msSamples: 0,
    };
    rollup.hits++;
    if (hit.responseMs !== null) {
      rollup.totalMs += hit.responseMs;
      rollup.msSamples++;
    }
    rollups.set(key, rollup);
  }

  await TrafficRepository.insertHits(site.id, hits);
  await TrafficRepository.upsertDaily(site.id, [...rollups.values()]);
  if (hits.length > 0) {
    await TrafficRepository.setLastHitAt(site.id, new Date(now).toISOString());
  }
  if (idemKey) {
    await env.KV.put(idemKey, "1", { expirationTtl: IDEMPOTENCY_TTL_SECONDS });
  }

  return Response.json(
    { accepted: hits.length, ignored },
    { status: 202, headers: { "Cache-Control": "no-store" } },
  );
}
