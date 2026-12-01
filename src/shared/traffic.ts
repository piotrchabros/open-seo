export const TRAFFIC_METHODS = ["cloudflare_logpush", "snippet"] as const;
export type TrafficMethod = (typeof TRAFFIC_METHODS)[number];
export const BOT_HITS_PATH = "/api/bot-hits";

export const AI_TRAFFIC_SETUP_DOCS_URL =
  "https://github.com/every-app/open-seo/blob/main/docs/AI_TRAFFIC_SETUP.md";
