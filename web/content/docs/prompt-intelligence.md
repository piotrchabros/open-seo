---
title: "Prompt Intelligence"
description: "Rate the prompts you track by priority, health, fit, and funnel stage, and see where your funnel is thin."
---

Prompt Intelligence helps you decide which tracked prompts matter most and where your coverage has gaps. Each prompt gets a rating, and the page combines it with your visibility results so you can see what to work on first.

You need [Prompt Tracking](/docs/ai-visibility) set up first. Prompt Intelligence rates the prompts you track, so with no tracker the page shows **Set up Prompt Tracking first** and a **Go to Prompt Tracking** button. Open it from **Prompt Intelligence** in the AI Visibility group of the sidebar.

## What gets rated

Every prompt is rated on four dimensions.

| Dimension    | Values                                                                                                                              | Who sets it                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Priority     | Very low, Low, Medium, High, Very high                                                                                              | AI, and you can override it |
| Funnel stage | Awareness, Consideration, Comparison, Decision                                                                                      | AI, and you can override it |
| Health       | Healthy, Average, Weak, with the main factor behind it: Too generic, Names your brand, Low buying intent, Ambiguous, or Off profile | AI only                     |
| Fit          | Fits, Partial fit, Off profile                                                                                                      | AI only                     |

The AI uses your project context to judge each prompt against your business. Add your business description and offering in project context to get better ratings.

## When rating runs

Rating starts on its own after you save a tracker that adds new prompts, whether you do it in the app or from your assistant. It also runs after website setup and AI research setup. It never runs when you open the page or on a schedule.

If some prompts are still unrated, their cells read **Awaiting rating** and a **Rate now** button appears in the toolbar. Select it to rate them. The page refreshes by itself for about two minutes after a change.

## Read the page

The toolbar has a date range (**Last 28 days** by default) and an engine filter. Four cards sit under it: **Business priority**, **Prompt health**, **Fit to business**, and **Prompts in set**, which also shows how many prompts are awaiting rating.

**Funnel coverage** is a matrix of topics against **Awareness**, **Consideration**, **Comparison**, and **Decision**, with a total per topic. The topic with the fewest prompts is marked **Least covered**. Use it to find stages where you track little or nothing.

The table lists each prompt with its priority, funnel stage, health, fit, and its visibility, citations, and average position for the chosen window. You can:

- Search prompts or topics, and filter by topic, priority, or health.
- Group rows by topic.
- Export the table to Sheets or CSV.
- Switch between the **Monitored** and **Archive** tabs.

Select rows to **Archive** them. On the **Archive** tab, select rows to **Restore** them, or to **Delete** them. Deleting removes a prompt's check history and can't be undone, so the app asks you to confirm first.

## Override priority and funnel stage

If you disagree with the AI, open the pencil menu on a prompt's **Priority** or **Funnel stage** and pick a value. The badge **Set by you** marks it.

Your choice survives re-rating and edits to the prompt, and it works without an AI key. You can change an override to another value but not reset it to the AI's rating. Health and fit can't be overridden.

## Credits and limits

Rating bills **AI Prompt Classification** credits as it is used, based on what the AI model costs. Prompts are rated in batches of 25. There is no monthly allowance for it, and reading the page, overriding, archiving, and exporting use no credits.

If you run out of credits, rating stops quietly and the remaining prompts stay **Awaiting rating**. Add credits and select **Rate now**.

The page can filter by up to 300 prompts at a time. **AI Ads** opens this page narrowed to a set of prompts and shows a chip with the number selected.

## Use your assistant

Connect [OpenSEO MCP](/docs/mcp) to work with ratings from your assistant.

- `get_prompt_intelligence` reads ratings and metrics, filtered by engine, topic, priority, health, or archived status. It returns up to 100 prompts and uses no credits.
- `update_prompt_classification` sets your own priority, funnel stage, or both for a prompt. It uses no credits.

- `rate_prompts_now` rates prompts that don't have a rating yet. It uses credits. Rating also runs after your assistant saves new prompts.

## Self-hosting

Rating needs `OPENROUTER_API_KEY`. Without it, the page still shows your metrics and lets you override, archive, and export. The three rating cards are replaced by **Ratings need an AI model key**, with a link to the OpenRouter API key setup guide, and unrated cells read **Needs AI key**. See the [self-hosting guides](/docs/self-hosting).
