import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { ingestBotHits } from "@/server/features/traffic/services/botHitIngest";

// Where a site's log pipeline or snippet posts the AI and SEO bot hits it saw.
// Authenticated by the site's ingest token, not a session.
export const Route = createFileRoute("/api/bot-hits")({
  server: {
    handlers: {
      POST: ({ request }) => ingestBotHits(request, env.BOT_HITS_RATE_LIMIT),
    },
  },
});
