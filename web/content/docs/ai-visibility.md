---
title: "AI Visibility"
description: "Research prompts, compare AI answers, and track brand mentions and citations."
---

AI Visibility helps you choose questions to track and see whether AI answers mention your brand, cite your website, or include competitors.

## Set up your project

Add your website, then complete the setup shown on the AI visibility pages. Research fills missing project context and generates keywords; existing context and competitors are preserved. Generating keywords does not automatically run paid prompt research for each one.

## Research, explore, and track

- **Prompt Research:** analyze a keyword to find the questions people ask about it, with the AI answers and cited sources. Choose a source: ChatGPT (US English only) or Google AI Overviews in your tracker's country and language, which is the default outside a US-English tracker. The questions come from DataForSEO's dataset, built mostly from Google "People also ask" questions; they are not logged AI prompts, and OpenSEO does not estimate how often they are asked in AI. The Relevant keywords list is yours to change: select **Edit** to add, reword, or remove keywords. Topics you track stay on the list.
- **Prompt Explorer:** try one prompt in ChatGPT, or add Claude, Gemini, and Perplexity to compare answers and available citations. These are API model answers and can differ from consumer-site answers collected by tracking.
- **Prompt Tracking:** save exact questions under topics, select engines and a market, then run a check or enable daily, weekly, or monthly tracking. Editing a question's wording starts a new question, so earlier answers keep the wording they were collected for. ChatGPT and Gemini are selected by default; Google AI Overviews, Google AI Mode, Claude, and Perplexity are also supported. Enabling tracking starts an initial check. Generated prompt suggestions are also checked live in Google AI Overviews for your market, ranked by opportunity, and those live answers use credits.
- **Competitors and Citations:** open these tabs in Prompt Tracking to review saved brand mentions, competitor appearances, and cited pages. Competitors come from shared Project context. Your brand counts as mentioned when its name or domain appears in an answer, and as cited when the answer links to your site. A Google AI Mode answer is saved with its product cards, so the product name and store on a card count too, and a site it links to in its text counts as cited. The name comes from **Brand name** in project context, or from the project name when that's blank, so you can name a project anything. A project still named "Default" goes by its domain, so `acme.com` and "Acme" both count. A new brand name applies from the next check. A failed check is not evidence that your brand was absent.

The trend chart includes manual and scheduled checks, using the latest finished run per day. Review and export saved results without using credits.

### Brand check for cited pages

Open **Citations** in Prompt Tracking and choose **Brand check**. It covers pages cited in at least two answers in the last 90 days, at most 200 of them. Each page gets a class: listicle, directory, or other or unknown. You can correct it, and your choice stays.

OpenSEO reads lists and directories after a tracking run, or when you select **Check pages**. It looks for your brand and your tracked competitors. The check is free and does not render JavaScript. A page it can't read shows "Could not be checked", which doesn't mean your brand is missing.

When a list or directory names a competitor but not you, an Outreach action appears in [**Actions**](/docs/actions#outreach). It shows the page, the check date and the answers that cite it, with a message you can edit and copy. OpenSEO never sends the message. Lists that load more entries on demand can't be read in full, so look at the page before you write.

### Overview and Answers

The **Overview** tab summarizes finished runs for a date range and an engine filter. Branded prompts and failed collections are left out, and a footnote shows how many failed collections were excluded.

- **Visibility:** the share of answers that mention your brand.
- **Reach Index:** visibility blended across engines. Every engine has the same weight, because public usage figures are not comparable across them.
- **Average position:** where your brand is first mentioned among tracked brands. 1 is best.
- **Citation rate:** the share of answers that cite your site as a source.
- **Sentiment:** a bar showing how many answers describe your brand as **Positive**, **Neutral**, or **Negative**, plus **Not assessed**.
- **Visibility by engine:** a chart comparing engines over the range.
- **Topics and prompts:** a table of visibility, reach, and average position for each topic and prompt.
- **Biggest movers:** the ten prompts whose visibility changed most compared with the previous period of the same length. Both periods need at least 7 days, so pick a longer range if it asks you to.

The **Answers** tab lists each collected answer under its date and prompt, marked **Mentioned** or **Not mentioned** with a sentiment badge. Filter by brand (yours or a competitor) and by sentiment. With **All brands** selected, the list shows answers that mention at least one tracked brand. It shows the first 300 answers that match.

### Tracking settings

Two switches in the Tracking settings control extra analysis:

- **Analyse sentiment:** rates how each answer presents your brand and competitors. It is on by default. Answers collected while it is off are not analysed later.
- **Track ads:** collects the ads shown in answers. See [AI ads](/docs/ai-ads).

## Credits and cost

Prompt research costs about $0.25 in credits per keyword. Explorer charges actual usage for uncached answers. Tracking shows a cost estimate before a check or schedule is started and bills each check as it collects answers. Run now collects live answers, which usually arrive within a minute and cost more per answer than scheduled checks. Checks stop when your credits run out.

Sentiment analysis is billed as used under **AI Mention Assessment**, and a check's estimate shows it as a separate line. Reading the Overview and Answers tabs uses no credits.

Tracking collects ChatGPT and Gemini answers from their consumer sites. Claude and Perplexity have no consumer-site collection, so every check, scheduled or Run now, asks their model API at live API pricing, which costs more per answer.

On hosted OpenSEO, Prompt Research and Prompt Explorer require the paid plan; prompt tracking only needs credits. Setup research uses available credits and is billed after completion.

Self-hosted users pay providers directly: set `DATAFORSEO_API_KEY` for research and answer collection, and `OPENROUTER_API_KEY` for setup research, Prompt Research, and generated prompt suggestions. Sentiment analysis also needs `OPENROUTER_API_KEY`; without it the sentiment bar asks for an AI model key. See the [self-hosting guides](/docs/self-hosting).

## Use your assistant

Connect [OpenSEO MCP](/docs/mcp) to research prompts, configure tracking and read saved results from your assistant. Ask for `get_ai_visibility_metrics` to get visibility, reach, position, and citation rate by engine, topic, or prompt for a date range. For a one-off answer, ask the assistant to use `explore_prompt`; it defaults to ChatGPT. Ask for `load_source_domain_metrics` to load Visits and DR for the domains cited in your answers. It is paid: it returns the estimate first and only runs when you pass a `maxCostUsd`. To change a tracker, `save_ai_visibility_tracker` accepts `trackAds` and `assessMentions`; `manage_prompts` archives, restores or permanently deletes archived prompts.

Use [AI Prompt Research](/docs/skills/ai-prompt-research) to find questions before tracking, or [AI Visibility Audit](/docs/skills/ai-visibility-audit) to investigate improvements using answers and cited pages.

## Related pages

- [Prompt intelligence](/docs/prompt-intelligence)
- [Brand analysis](/docs/brand-analysis)
