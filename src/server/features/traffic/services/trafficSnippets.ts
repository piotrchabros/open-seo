import { AI_BOTS } from "@/shared/ai-bots";

/** @public Used by TrafficService. */
export type TrafficSnippets = {
  cloudflareLogpush: string;
  cloudflareWorker: string;
  node: string;
  php: string;
  nginx: string;
};

const TOKEN_PLACEHOLDER = "OPENSEO_BOT_HITS_TOKEN";

// Cheap prefilter so servers only forward requests that can be a catalog bot.
// The ingest endpoint still matches the exact bot, so this may over-match.
const UA_PATTERN = AI_BOTS.map((bot) => bot.uaPattern.source).join("|");

/** @public Used by TrafficService. */
export function buildTrafficSnippets(ingestUrl: string): TrafficSnippets {
  const cloudflareLogpush = `# Cloudflare Logpush job for bot hits (Enterprise plans, or any plan via the API).
# The job must use only the fields listed below. The endpoint reads exactly
# these fields, and extra ones only add log volume.
# Replace <YOUR_TOKEN> with the token shown once when you connect.
curl -X POST "https://api.cloudflare.com/client/v4/zones/<ZONE_ID>/logpush/jobs" \\
  -H "Authorization: Bearer <CLOUDFLARE_API_TOKEN>" \\
  -H "Content-Type: application/json" \\
  --data '{
    "name": "openseo-bot-hits",
    "dataset": "http_requests",
    "enabled": true,
    "destination_conf": "${ingestUrl}?header_Authorization=Bearer%20<YOUR_TOKEN>",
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
  }'`;

  const cloudflareWorker = `// Cloudflare Worker route on your zone. Set the secret with:
//   wrangler secret put ${TOKEN_PLACEHOLDER}
const BOT_PATTERN = /${UA_PATTERN}/i;

export default {
  async fetch(request, env, ctx) {
    const response = await fetch(request);
    const ua = request.headers.get("user-agent") ?? "";
    if (BOT_PATTERN.test(ua)) {
      const url = new URL(request.url);
      const event = {
        ts: Date.now(),
        ua,
        ip: request.headers.get("cf-connecting-ip") ?? "",
        host: url.hostname,
        path: url.pathname,
        status: response.status,
        redirect: response.headers.get("location"),
      };
      ctx.waitUntil(
        fetch("${ingestUrl}", {
          method: "POST",
          headers: {
            authorization: \`Bearer \${env.${TOKEN_PLACEHOLDER}}\`,
            "content-type": "application/json",
            "idempotency-key": crypto.randomUUID(),
          },
          body: JSON.stringify({ events: [event] }),
        }).catch(() => {}),
      );
    }
    return response;
  },
};`;

  const node = `// Express-style middleware. Set ${TOKEN_PLACEHOLDER} in the environment.
import { randomUUID } from "node:crypto";

const BOT_PATTERN = /${UA_PATTERN}/i;

export function openseoBotHits(req, res, next) {
  const ua = req.headers["user-agent"] ?? "";
  if (!BOT_PATTERN.test(ua)) return next();
  res.on("finish", () => {
    fetch("${ingestUrl}", {
      method: "POST",
      headers: {
        authorization: \`Bearer \${process.env.${TOKEN_PLACEHOLDER}}\`,
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({
        events: [
          {
            ts: Date.now(),
            ua,
            ip: req.ip ?? "",
            host: req.hostname,
            path: req.path,
            status: res.statusCode,
            redirect: res.getHeader("location") ?? null,
          },
        ],
      }),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
  });
  next();
}`;

  const phpPattern = UA_PATTERN.replaceAll("/", "\\/");
  const php = `<?php
// Include at the very top of your entry script (index.php).
// Set ${TOKEN_PLACEHOLDER} in the environment.
$openseoUa = $_SERVER['HTTP_USER_AGENT'] ?? '';
if (preg_match('/${phpPattern}/i', $openseoUa)) {
    register_shutdown_function(function () use ($openseoUa) {
        $token = getenv('${TOKEN_PLACEHOLDER}');
        $event = [
            'ts' => (int) (microtime(true) * 1000),
            'ua' => $openseoUa,
            'ip' => $_SERVER['REMOTE_ADDR'] ?? '',
            'host' => $_SERVER['HTTP_HOST'] ?? '',
            'path' => parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH),
            'status' => http_response_code() ?: 200,
        ];
        $ch = curl_init('${ingestUrl}');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $token,
                'Content-Type: application/json',
                'Idempotency-Key: ' . bin2hex(random_bytes(16)),
            ],
            CURLOPT_POSTFIELDS => json_encode(['events' => [$event]]),
            CURLOPT_TIMEOUT => 2,
            CURLOPT_RETURNTRANSFER => true,
        ]);
        curl_exec($ch);
        curl_close($ch);
    });
}`;

  const nginx = `# nginx: write one JSON line per bot request, then forward batches.
# http {} block: flag bot user agents.
map $http_user_agent $bot_hit {
    default 0;
    ~*(${UA_PATTERN}) 1;
}

log_format openseo_bots escape=json
  '{"ts":"$msec","ua":"$http_user_agent","ip":"$remote_addr",'
  '"host":"$host","path":"$uri","status":$status,'
  '"redirect":"$sent_http_location"}';

# server {} block:
access_log /var/log/nginx/openseo-bots.log openseo_bots if=$bot_hit;

# Forwarder, run from cron every minute (needs curl and jq). $msec is seconds
# with milliseconds, which the endpoint accepts as-is.
#   export ${TOKEN_PLACEHOLDER}=<YOUR_TOKEN>
#   f=/var/log/nginx/openseo-bots.log
#   if [ -s "$f" ]; then
#     mv "$f" "$f.sending" && nginx -s reopen
#     key=$(sha256sum "$f.sending" | cut -d' ' -f1)
#     jq -c '.ts |= tonumber' "$f.sending" | jq -cs '{events: .}' |
#       curl -sS -m 10 -X POST "${ingestUrl}" \\
#         -H "Authorization: Bearer $${TOKEN_PLACEHOLDER}" \\
#         -H "Idempotency-Key: $key" \\
#         -H "Content-Type: application/json" --data-binary @- &&
#       : > "$f.sending"
#   fi`;

  return { cloudflareLogpush, cloudflareWorker, node, php, nginx };
}
