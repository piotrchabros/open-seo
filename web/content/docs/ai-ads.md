---
title: "AI Ads"
description: "See which advertisers appear next to Google AI Overview and AI Mode answers for your tracked prompts."
---

AI Ads shows who advertises in AI answers for the prompts you track. Use it to find out which of your prompts are already monetized, who is paying for them, and which prompts still have no ads.

Ads are collected for **Google AI Overview** and **Google AI Mode** only. ChatGPT, Gemini, Claude, and Perplexity ads are not collected.

## Turn on ad tracking

Ad tracking is off by default and works on top of [Prompt Tracking](/docs/ai-visibility).

1. Open **Prompt Tracking** and select **Tracking settings**.
2. Switch on **Track ads**.
3. Make sure Google AI Overview or Google AI Mode is one of the tracker's engines.

From then on, each Google AI Overview and AI Mode check also records the sponsored results shown with the answer. History starts when you turn the switch on. Earlier runs can't be reconstructed, so the page fills in as new checks finish.

## Read the page

Open **AI Ads** in the AI Visibility group of the sidebar. Pick an engine and a date range at the top. If you haven't set up prompt tracking yet, the page asks you to do that first.

The page can tell you why it has nothing to show:

- **Ads are not collected for {engine}:** you picked an engine other than Google AI Overview or AI Mode.
- **Ad tracking is off:** select **Turn on Track ads in tracking settings**.
- **No answers with ad data in this period yet:** tracking has to be on when an answer is collected, so check a later date range or wait for the next check.
- **No ads in this period:** answers were collected and none showed ads. That category isn't monetized yet.

### Cards

- **Monetized prompts:** how many of your tracked prompts showed an ad, out of the total, with a percentage. A prompt counts as monetized if any one answer in the period showed an ad.
- **Advertisers:** how many different advertisers appeared. An advertiser is a registrable domain, so `shop.example.com` and `www.example.com` count as one.
- **Active creatives:** how many distinct ads appeared, with the change against the previous period. A creative is a unique combination of advertiser domain, title, and URL.
- **New advertisers:** advertisers seen for the first time in this project during the period.

### Insights

When some prompts have no ads, an **Opportunity** note tells you how many, and which topic group has the most. Select **Show free prompts** to open [Prompt Intelligence](/docs/prompt-intelligence) filtered to those prompts. A **New** note lists advertisers that showed up this period.

### Placements table

The table lists each ad that was shown.

| Column         | What it shows                 |
| -------------- | ----------------------------- |
| **Date**       | When the answer was collected |
| **Prompt**     | The tracked prompt            |
| **Advertiser** | The advertiser's domain       |
| **Type**       | **Text ad** or **Shopping**   |
| **Creative**   | The ad's title                |
| **Position**   | Where the ad appeared         |

Use **Filter by advertiser or prompt** to narrow the list, and export it as CSV. The page loads up to 5,000 placements, and OpenSEO keeps up to 50 per answer.

## Credits and limits

Ad tracking uses no extra credits. Ads are read from the search result that tracking already collects, so you pay only for the tracking itself. See [AI Visibility](/docs/ai-visibility) for tracking costs. Reading the AI Ads page also uses no credits.

There is no monthly allowance for ads.

## Use your assistant

Connect [OpenSEO MCP](/docs/mcp) to read ad data from your assistant.

- `get_ai_ads` returns the cards and placements. It defaults to Google AI Overview, the last 28 days, and 100 placements.
- `save_ai_visibility_tracker` with `trackAds` set to `true` turns on Track ads for a tracker.

## Self-hosting

Ads come from the same provider data as prompt tracking, so set `DATAFORSEO_API_KEY`. See the [self-hosting guides](/docs/self-hosting).
