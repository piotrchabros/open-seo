type AiBotCategory =
  | "ai_assistant"
  | "ai_agent"
  | "ai_search_crawler"
  | "seo_crawler";

type AiBotVerification =
  | { kind: "ip_ranges"; url: string }
  | { kind: "rdns"; suffixes: readonly string[] }
  | { kind: "web_bot_auth" }
  | { kind: "none" };

type AiBot = {
  /** Exact robots.txt user-agent token. */
  id: string;
  name: string;
  operator: string;
  /**
   * ai_assistant: fetches triggered by a user's request.
   * ai_search_crawler: builds an AI answer index.
   * ai_agent: AI-company training or autonomous crawlers.
   * seo_crawler: classic search and SEO tool crawlers.
   */
  category: AiBotCategory;
  uaPattern: RegExp;
  verification: AiBotVerification;
};

// Order matters: matchBot returns the first hit, so specific tokens come
// before the general ones they contain (Claude-User before ClaudeBot,
// Applebot-Extended before Applebot).
export const AI_BOTS = [
  {
    id: "ChatGPT-User",
    name: "ChatGPT-User",
    operator: "OpenAI",
    category: "ai_assistant",
    uaPattern: /\bChatGPT-User\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://openai.com/chatgpt-user.json",
    },
  },
  {
    id: "Claude-User",
    name: "Claude-User",
    operator: "Anthropic",
    category: "ai_assistant",
    uaPattern: /\bClaude-User\b/i,
    verification: { kind: "none" },
  },
  {
    id: "Perplexity-User",
    name: "Perplexity-User",
    operator: "Perplexity",
    category: "ai_assistant",
    uaPattern: /\bPerplexity-User\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://www.perplexity.com/perplexity-user.json",
    },
  },
  {
    id: "OAI-SearchBot",
    name: "OAI-SearchBot",
    operator: "OpenAI",
    category: "ai_search_crawler",
    uaPattern: /\bOAI-SearchBot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://openai.com/searchbot.json",
    },
  },
  {
    id: "Claude-SearchBot",
    name: "Claude-SearchBot",
    operator: "Anthropic",
    category: "ai_search_crawler",
    uaPattern: /\bClaude-SearchBot\b/i,
    verification: { kind: "none" },
  },
  {
    id: "PerplexityBot",
    name: "PerplexityBot",
    operator: "Perplexity",
    category: "ai_search_crawler",
    uaPattern: /\bPerplexityBot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://www.perplexity.com/perplexitybot.json",
    },
  },
  {
    id: "DuckAssistBot",
    name: "DuckAssistBot",
    operator: "DuckDuckGo",
    category: "ai_search_crawler",
    uaPattern: /\bDuckAssistBot\b/i,
    verification: { kind: "none" },
  },
  {
    id: "GPTBot",
    name: "GPTBot",
    operator: "OpenAI",
    category: "ai_agent",
    uaPattern: /\bGPTBot\b/i,
    verification: { kind: "ip_ranges", url: "https://openai.com/gptbot.json" },
  },
  {
    id: "ClaudeBot",
    name: "ClaudeBot",
    operator: "Anthropic",
    category: "ai_agent",
    uaPattern: /\bClaudeBot\b/i,
    verification: { kind: "none" },
  },
  {
    id: "CCBot",
    name: "CCBot",
    operator: "Common Crawl",
    category: "ai_agent",
    uaPattern: /\bCCBot\b/i,
    verification: { kind: "none" },
  },
  {
    id: "Bytespider",
    name: "Bytespider",
    operator: "ByteDance",
    category: "ai_agent",
    uaPattern: /\bBytespider\b/i,
    verification: { kind: "none" },
  },
  {
    id: "Meta-ExternalAgent",
    name: "Meta-ExternalAgent",
    operator: "Meta",
    category: "ai_agent",
    uaPattern: /\bMeta-ExternalAgent\b/i,
    verification: { kind: "none" },
  },
  // robots.txt-only token: no request is ever sent with this user agent, so
  // there is nothing to verify.
  {
    id: "Google-Extended",
    name: "Google-Extended",
    operator: "Google",
    category: "ai_agent",
    uaPattern: /\bGoogle-Extended\b/i,
    verification: { kind: "none" },
  },
  // robots.txt-only token, same as Google-Extended.
  {
    id: "Applebot-Extended",
    name: "Applebot-Extended",
    operator: "Apple",
    category: "ai_agent",
    uaPattern: /\bApplebot-Extended\b/i,
    verification: { kind: "none" },
  },
  {
    id: "Googlebot",
    name: "Googlebot",
    operator: "Google",
    category: "seo_crawler",
    uaPattern: /\bGooglebot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://developers.google.com/static/search/apis/ipranges/googlebot.json",
    },
  },
  {
    // UAs spell it lowercase ("bingbot/2.0"); the token is Bingbot.
    id: "Bingbot",
    name: "Bingbot",
    operator: "Microsoft",
    category: "seo_crawler",
    uaPattern: /\bbingbot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://www.bing.com/toolbox/bingbot.json",
    },
  },
  {
    id: "Applebot",
    name: "Applebot",
    operator: "Apple",
    category: "seo_crawler",
    uaPattern: /\bApplebot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://search.developer.apple.com/applebot.json",
    },
  },
  {
    id: "AhrefsBot",
    name: "AhrefsBot",
    operator: "Ahrefs",
    category: "seo_crawler",
    uaPattern: /\bAhrefsBot\b/i,
    verification: {
      kind: "ip_ranges",
      url: "https://api.ahrefs.com/v3/public/crawler-ip-ranges",
    },
  },
  {
    id: "SemrushBot",
    name: "SemrushBot",
    operator: "Semrush",
    category: "seo_crawler",
    uaPattern: /\bSemrushBot\b/i,
    verification: { kind: "rdns", suffixes: ["semrush.com"] },
  },
  {
    id: "YandexBot",
    name: "YandexBot",
    operator: "Yandex",
    category: "seo_crawler",
    uaPattern: /\bYandexBot\b/i,
    verification: {
      kind: "rdns",
      suffixes: ["yandex.ru", "yandex.net", "yandex.com"],
    },
  },
] as const satisfies readonly AiBot[];

/** Bots with no published verification method. Stored with verified=0 but counted, labelled "unverifiable". */
export const UNVERIFIABLE_BOT_IDS: readonly string[] = AI_BOTS.filter(
  (bot) => bot.verification.kind === "none",
).map((bot) => bot.id);

export function matchBot(userAgent: string): (typeof AI_BOTS)[number] | null {
  return AI_BOTS.find((bot) => bot.uaPattern.test(userAgent)) ?? null;
}

export const AI_REFERRER_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "www.perplexity.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "claude.ai",
  "chat.deepseek.com",
  "you.com",
  "meta.ai",
] as const;

export const AI_CRAWL_CHECK_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "PerplexityBot",
] as const;
