# AI traffic setup

The Traffic page shows which AI assistants, AI search crawlers, and other bots
request your pages. OpenSEO can only see these requests if your site or CDN
sends them over, because bots don't run JavaScript analytics tags and never
show up in Google Analytics. You connect a log source once per project. This
page covers the options.

## What OpenSEO records

For each request from a bot in OpenSEO's catalog, OpenSEO stores the time, bot,
path, response status, redirect target (if any), and response time. Requests
from user agents outside the catalog are dropped. So are requests for hosts
that aren't your project's domain or one of its subdomains.

## 1) Connect a project

1. Open the project's **Traffic** page and go to **Settings**.
2. Connect the site. OpenSEO shows an ingest token (starts with `osb_`) and the
   ingest URL, `https://your-openseo-domain.com/api/bot-hits`.
3. Copy the token. It is shown once. If you lose it, generate a new one.

Every request to the endpoint sends the token as
`Authorization: Bearer <token>`. The Traffic settings page also shows
ready-to-copy snippets for each option below, with your ingest URL filled in.

## 2) Send requests to OpenSEO

Pick one option.

### Cloudflare Logpush

If your site is behind Cloudflare, Logpush sends request logs directly, with no
code on your server. Logpush is available on Enterprise plans, or on any plan
through the API.

Create the job with the Cloudflare API:

```bash
curl -X POST "https://api.cloudflare.com/client/v4/zones/<ZONE_ID>/logpush/jobs" \
  -H "Authorization: Bearer <CLOUDFLARE_API_TOKEN>" \
  -H "Content-Type: application/json" \
  --data '{
    "name": "openseo-bot-hits",
    "dataset": "http_requests",
    "enabled": true,
    "destination_conf": "https://your-openseo-domain.com/api/bot-hits?header_Authorization=Bearer%20<YOUR_TOKEN>",
    "output_options": {
      "field_names": [
        "EdgeStartTimestamp",
        "ClientRequestUserAgent",
        "ClientIP",
        "ClientRequestPath",
        "EdgeResponseStatus",
        "OriginResponseDurationMs",
        "ClientRequestHost"
      ],
      "timestamp_format": "rfc3339",
      "max_upload_records": 1000
    }
  }'
```

- The `header_Authorization` parameter in `destination_conf` is how Cloudflare
  sends the token. Write the space as `%20`.
- Use only the seven fields shown. OpenSEO reads exactly these, and extra
  fields only add log volume.
- Optional: to record where redirects point, add a Logpush custom field for the
  `location` response header (Cloudflare's "Custom fields" ruleset) and add
  `"ResponseHeaders"` to `field_names`.
- Keep `max_upload_records` at `1000` so each upload stays under the endpoint's
  size limits (see [Limits](#limits)).
- HTTP destinations need no ownership challenge. Cloudflare checks the
  destination by uploading a small test file, and the endpoint accepts it.

### Cloudflare Worker

A Worker route on your zone forwards bot requests as they happen. The snippet
checks the user agent against the bot catalog, then posts a JSON event in the
background with `ctx.waitUntil`, so it doesn't slow the response. Store the
token as a secret named `OPENSEO_BOT_HITS_TOKEN`:

```bash
wrangler secret put OPENSEO_BOT_HITS_TOKEN
```

### Node and Express

Middleware that waits for the response to finish, then posts an event. The
request has a 2 second timeout and failures are ignored, so a problem on the
OpenSEO side never affects your site. Set `OPENSEO_BOT_HITS_TOKEN` in the
environment.

### PHP

A short block at the top of your entry script (for example `index.php`) that
posts an event with cURL when the request ends. It uses a 2 second timeout.
Set `OPENSEO_BOT_HITS_TOKEN` in the environment.

### nginx

nginx writes one JSON line per bot request to a separate log file, and a small
script run by cron every minute (it needs `curl` and `jq`) posts the lines to
OpenSEO in batches. This works for sites that can't run code per request.

The Worker, Node, and PHP snippets send one request per bot hit. The Logpush
and nginx options send batches.

## Request format

Custom integrations can post JSON directly:

```http
POST /api/bot-hits
Authorization: Bearer <token>
Content-Type: application/json

{ "events": [ { "ts": "2026-12-01T10:00:00Z", "ua": "...", "ip": "203.0.113.5",
  "host": "example.com", "path": "/pricing", "status": 200, "redirect": null, "ms": 84 } ] }
```

`ts` is an ISO timestamp or a Unix time in milliseconds. `redirect` and `ms`
are optional. Events older than 30 days or more than a day in the future are
ignored. The endpoint also accepts gzipped Logpush NDJSON.

A successful request returns `202` with `{ "accepted": n, "ignored": m }`.
`ignored` counts events that were dropped for the reasons above.

### Limits

- Bodies are limited to 1 MB, compressed or not, and 5,000 events per request.
  Larger requests get `413`.
- A missing or unknown token gets `401`. A malformed body gets `400`.
- If the deployment has a per-token rate limit configured, going over it gets
  `429`.

## Self-hosting behind Cloudflare Access

The ingest endpoint must be reachable without a login, because Logpush and your
servers can't sign in. The token protects it instead. If you put OpenSEO behind
Cloudflare Access, add an Access application for
`your-openseo-domain.com/api/bot-hits` with a **Bypass** policy. The rest of
the site stays protected.

## Bot verification

Anyone can put "GPTBot" in a user agent, so OpenSEO checks each hit against the
operator's published IP ranges or reverse DNS where the operator offers one.
Hits that pass are marked verified. Hits that fail a check are stored as
unverified, and so are hits from bots whose operators publish no way to verify
them (for example ClaudeBot, CCBot and Meta-ExternalAgent). Totals, platform
shares, top pages, crawl health and sitemap coverage count verified hits only.
Unverified hits appear in the Logs tab with an "Unverified" badge.

IP ranges are refreshed daily.

## Privacy and retention

- Client IP addresses are used for verification and then discarded. OpenSEO
  never stores them.
- Individual hits are kept for 30 days.
- Daily rollups, which the charts use, are kept after that.
- The Traffic page reports up to the last full UTC day. Today's hits show up
  tomorrow, and the page shows the date its data runs until.

## Limitations

- Logpush may redeliver a batch after a network error, which can double-count
  a few hits.
- Hits are only recorded once the connection is set up. OpenSEO can't see
  history from before then.
