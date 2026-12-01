# Contract: Bot-hit ingest endpoint (US8, public)

`POST /api/bot-hits`

This route is public. It is listed under `public` in `everyapp.config.ts` and dispatched by its own path branch in `server.ts`. On Cloudflare Access self-host deployments, the setup docs tell users to bypass Access for this path.

## Authentication

- `Authorization: Bearer <token>`. The token is 32 random bytes, base64url, prefixed `osb_`.
- The token's shape is validated before any DB read.
- Lookup is by SHA-256 hash.
- Unknown tokens return `401` with no body detail.

## Limits

- Body ≤ 1 MB, compressed or not → otherwise `413`.
- ≤ 5,000 events per request → otherwise `413`.
- Optional per-token rate limit (`BOT_HITS_RATE_LIMIT`) → `429`.

## Accepted bodies

1. **Cloudflare Logpush HTTP destination**: `Content-Encoding: gzip`, NDJSON. The fields read are `EdgeStartTimestamp`, `ClientRequestUserAgent`, `ClientIP`, `ClientRequestPath`, `EdgeResponseStatus`, `OriginResponseDurationMs`, `ClientRequestHost` and the redirect target from `EdgeResponseHeaders.location`, falling back to the custom-field `ResponseHeaders.location` (both optional). Logpush ownership-challenge files are acknowledged with `200`.
2. **OpenSEO snippet**: `Content-Type: application/json`, of the form
   ```json
   { "events": [ { "ts": "2026-12-01T10:00:00Z", "ua": "...", "ip": "203.0.113.5", "host": "example.com", "path": "/pricing", "status": 200, "redirect": null, "ms": 84 } ] }
   ```

## Processing

1. Drop events whose `host` doesn't match the project domain (or a subdomain of it).
2. Drop user agents that aren't in the catalog.
3. Verify each event's bot (IP ranges, rDNS or signature). Both outcomes store `verified=0`. Reads count a hit when `verified = 1` or its `bot_id` is in the catalog's unverifiable set (`verification.kind: 'none'`, e.g. Claude bots, CCBot). A bot with a verification method that fails it is spoofed: shown in Logs as "Unverified", never counted.
4. Discard the IP address. It is never stored.
5. Insert into `bot_hits` and upsert `bot_hit_daily` in batches of 100.

## Response

`202 { "accepted": n, "ignored": m }`

## Errors

`400` for an unparseable body, `401`, `413`, `429`. Ingest is idempotent per request ID only when the snippet sends `Idempotency-Key`. Logpush retries may double-count within the provider's retry window, which is acceptable and documented.
