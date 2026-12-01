---
title: "AI traffic"
description: "See which AI assistants, AI crawlers and search bots visit your site, connect a log source, and check which pages they fetch."
---

AI traffic shows which AI assistants, AI search crawlers and search bots request your pages. Bots don't run JavaScript analytics tags, so they never show up in Google Analytics. To see them, your CDN or server sends its request logs to OpenSEO, which keeps the requests that come from known bots.

## Connect your site

Open **AI Traffic** in the **My Site** section of the sidebar. Until a site is connected, the page shows **Connect your site**.

1. Go to the **Settings** tab. The project needs a website first.
2. In the **Connection** card, choose how your site sends logs:
   - **Cloudflare Logpush**: Cloudflare sends your site's request logs. Nothing to install.
   - **Server snippet**: a few lines in your Worker, Node, PHP or nginx setup.
3. Click **Connect site**. You need permission to manage integrations.
4. Copy the **Ingest token** and **Ingest URL** now. The token starts with `osb_` and is shown once.
5. Finish the setup on your side with the snippet shown under the token. The [setup guide](https://github.com/every-app/open-seo/blob/main/docs/AI_TRAFFIC_SETUP.md) has the full Logpush job and server snippets, with the fields to send.

Each project connects one site. Once it's connected, the card shows the last four characters of the token, when you connected, and when the last hit arrived.

Use **Rotate token** if you lose the token or it leaks. The old token stops working right away, so update your Logpush job or server snippet with the new one.

**Disconnect** removes the connection and deletes the hits OpenSEO recorded for that site, so reconnecting starts from zero.

OpenSEO only keeps requests from bots it recognizes, for your project's domain and its subdomains. Visitor IP addresses are used to check that a request really came from the bot it claims to be, and are never stored. Query strings are stripped from paths.

## What each tab shows

Every tab can be set to the last 7, 30 (the default) or 90 days, and filtered to one bot or a group of bots: **AI assistants**, **AI search crawlers**, **AI training and agents** or **Search and SEO crawlers**. A **Live** badge appears when a hit arrived in the last 24 hours.

- **Overview:** your latest AI visit, the share of visits by AI platform, a few insights, and **AI visits over time** with a **Compare** option. It also shows **AI referrals from Google Analytics** when GA4 is connected (see below).
- **AI traffic:** total visits, unique pages, average visits per day, and a visits-per-day chart, with tables of AI platforms, top pages and recent visits. **Estimated citations** counts the pages ChatGPT-User fetched, which is what ChatGPT does when it opens a page to answer a question. **Crawl health** groups responses into 2xx to 5xx and shows a **Warning** badge when more than 10% of responses are redirects, 5% are 4xx errors or 1% are 5xx errors, with a table of the problem pages.
- **SEO crawlers:** the same view for Googlebot, Bingbot, Applebot, AhrefsBot, SemrushBot and YandexBot, with the most active crawlers and their crawl health.
- **Logs:** the raw hits, including today's and ones that failed verification. Columns are **Time**, **Bot**, **Verified** (Verified, Unverifiable or Unverified), **Path**, **Status**, **Redirect to** and **Response (ms)**. Raw hits are kept for 30 days.

The charts and totals count verified and unverifiable hits for full UTC days, through yesterday. The page says **Data until** with the last date included, and today's visits appear tomorrow. **Logs** is the only place that shows today. The **Total visits** card says how many of its visits came from unverifiable bots.

## How bots are verified

Anyone can put "GPTBot" in a user agent, so OpenSEO checks each request where it can:

- OpenAI, Perplexity, Google, Bing, Apple and Ahrefs bots are checked against the IP ranges those companies publish.
- Semrush and Yandex bots are checked with a reverse DNS lookup that is confirmed forward.

Some bots have no published way to verify them. Every Anthropic bot (Claude-User, Claude-SearchBot and ClaudeBot) falls in this group, along with CCBot, Bytespider, Meta-ExternalAgent, DuckAssistBot, Google-Extended and Applebot-Extended. Their requests are counted in the charts and totals and labelled **Unverifiable**. A request that claims to be a bot we can verify but fails the check is treated as spoofed. **Logs** shows it as **Unverified**, and it is never counted.

## Sitemap coverage

On the **SEO crawlers** tab, **Sitemap coverage** compares your sitemap with the latest verified or unverifiable crawler visit to each URL.

1. Leave **Sitemap URL (optional)** empty to let OpenSEO find your sitemap, or enter its address.
2. Click **Sync sitemap**.

Each URL is marked **Recent** (visited in the last 7 days), **Stale**, or **Never visited**. Never visited depends on the period you picked, so a 30-day view only flags URLs with no visit in 30 days. OpenSEO reads up to 10,000 URLs and re-syncs the sitemap daily once you've synced it. Use **Remove** to clear it.

## AI referrals from Google Analytics

If you [connected Google Analytics](/docs/google-integrations), the **Overview** tab adds **AI referrals from Google Analytics**: AI sessions, engaged sessions, engagement rate, average session duration and key events, with tables of referral sources and top landing pages. It counts sessions that arrived from ChatGPT, Perplexity, Gemini, Copilot, Claude, DeepSeek, You.com and Meta AI. These are people who clicked through, not bot visits.

## Credits and limits

AI traffic uses no credits, and has no plan limit. There is no monthly allowance to track.

- Raw hits are kept for 30 days. Daily totals behind the charts are kept after that.
- A request is dropped if its user agent isn't one of the 20 known bots, its host isn't your domain, or its timestamp is more than 30 days old.
- Don't send the same batch twice. OpenSEO doesn't deduplicate, so a redelivered batch counts twice.

## Use your assistant

Connect [OpenSEO MCP](/docs/mcp), or use the in-app chat, and ask your assistant to use `get_ai_traffic`. It reads the overview, AI, SEO crawler and sitemap views for a date range. Connecting, rotating the token and syncing the sitemap are only available in the app.

## Self-hosting

AI traffic works on a self-hosted install without extra API keys. The endpoint at `/api/bot-hits` needs to be reachable from the internet, because Cloudflare and your servers post to it. If you protect your instance with Cloudflare Access, add an Access application for the path `/api/bot-hits` with a Bypass policy. Otherwise Access blocks the bots' logs. See the [self-hosting guides](/docs/self-hosting) for the rest of the setup.
