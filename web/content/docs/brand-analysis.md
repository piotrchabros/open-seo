---
title: "Brand Analysis"
description: "See how AI assistants describe your brand, where they contradict your own facts, and which topics they recommend competitors for instead of you."
---

Brand Analysis reads the AI answers you already collected and shows how assistants talk about your brand: the sentiment of what they say, statements that conflict with your own facts, and topics where a competitor is recommended instead of you.

## Before you start

Brand Analysis works on answers collected by [AI visibility](/docs/ai-visibility) tracking, so finish the AI visibility setup and run at least one check first. It doesn't collect new answers. If the chosen period has no tracked answers, the run stops with "No tracked AI answers in this period". It looks at non-branded prompts and the competitors you track.

## Run an analysis

1. Open **Brand Analysis** in the sidebar, under AI Visibility.
2. Pick a period: **Last 7 days**, **Last 28 days** (the default) or **Last 90 days**.
3. Select **Run analysis**. The button shows the expected time and, on hosted OpenSEO, the estimated credits.

The status line shows when you last analysed and, on hosted OpenSEO, how many analyses you have used this month. A run takes a few minutes. Results appear on the page when it finishes, so you can leave and come back. If a run fails, the page says so; run it again or open an earlier run from the history.

Analyses run when you start them. There is no schedule.

## Read the results

The cards at the top show:

- **Brand sentiment:** the share of assessed mentions that are positive.
- **Consistency issues:** statements that conflict with your facts.
- **Topics detected:** topics found in your answers.
- **Unique leaders:** how many different brands lead a topic.
- **Context gaps:** topics where a competitor is recommended more often than you.

A line chart tracks sentiment across runs, and a second chart shows how many gaps were critical, moderate or low in each run.

Sentiment is not calculated again here. It comes from the per-answer sentiment analysis that runs with Prompt Tracking, so a period with answers collected while **Analyse sentiment** was off has less to show.

### Gap table

Each row is a topic where a tracked competitor is mentioned in more answers than you.

- **Leader:** the tracked brand with the highest share of mentions for that topic, with the number of models that recommended it and its average position.
- **Gap:** the leader's share minus yours. Above 66% is critical, 33% to 66% is moderate, and 1% to 32% is low.
- **Why the leader wins** and **Why we are missing:** a short explanation of each side.

Search by topic or leader, or export the table as CSV. Select a row to see the answers where the leader was recommended instead of your brand.

To turn a gap into an article, select **Write for this gap** in that panel. OpenSEO adds a Write recommendation to the [content studio](/docs/content-studio) for the tracked prompt that appears in most of those answers, and the button changes to **Open content**. Adding it uses no credits and doesn't write anything yet: select **Write** on the recommendation to start the article. The button is unavailable while the answers load or when the topic has no stored answers. If you already have an article for that prompt, you see "You already have an article for this gap's prompt."

### Explanations

OpenSEO explains up to 25 gap topics per run. Each explanation is grounded in sample answers for that topic, your project context, your company profile and excerpts from your [knowledge base](/docs/knowledge-base). Adding facts and pages to the knowledge base gives the explanations more to work with. A topic that could not be explained shows **Not explained**.

### Consistency audit

The audit compares what AI says about your brand, taken from up to 30 answers that mention it, with the facts in your project. Each conflict is listed with the statement and the fact it contradicts. If nothing conflicts you see "No contradictions found", and if no answers mention your brand there is nothing to audit.

## History

**Analysis history** lists your last 30 runs with their status (queued, running, completed or failed) and how many answers each one analysed. Open a run to see its results. Only one analysis can run per project at a time; starting another shows "An analysis is already running for this project." A run that stopped without finishing is replaced when you start a new one.

## Credits and limits

Each run is billed as used under **Brand Analysis**. The estimate shown before you start is an upper bound, so the final charge is usually lower. On hosted OpenSEO you need at least the estimated credits to start. If credits run out during a run, the remaining topics show **Not explained**, the audit is skipped, and the run still completes.

Hosted OpenSEO also has a monthly allowance of analyses per organization, which resets on the 1st (UTC):

| Plan   | Analyses per month |
| ------ | ------------------ |
| Free   | 2                  |
| Pro    | 10                 |
| Agency | 30                 |

A completed run uses one analysis. A failed run gives its allowance back. Self-hosted installs have no allowance.

## Use your assistant

Connect [OpenSEO MCP](/docs/mcp) to use these tools:

- `run_brand_analysis`: start an analysis for a project over a date range. It uses credits.
- `get_brand_analysis`: read the latest analysis, or a specific run by ID. It uses no credits.
- `create_recommendation_from_gap`: turn a gap topic into a recommendation in the [content studio](/docs/content-studio).

## Self-hosting

Brand Analysis needs `OPENROUTER_API_KEY` for the explanations and the audit. Without it, **Run analysis** shows "Brand analysis needs an OpenRouter API key (OPENROUTER_API_KEY)." See the [self-hosting guides](/docs/self-hosting).
