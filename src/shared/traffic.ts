export const TRAFFIC_METHODS = ["cloudflare_logpush", "snippet"] as const;
export type TrafficMethod = (typeof TRAFFIC_METHODS)[number];
export const BOT_HITS_PATH = "/api/bot-hits";
