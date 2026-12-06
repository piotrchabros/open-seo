---
title: "Actions"
description: "Find, assign and finish the work that improves your visibility, then see what changed in your AI visibility, search clicks and rankings after each action was done."
---

Actions collect what your checks found into one list of work: site audit issues, schema and content recommendations, and cited pages that name your competitors but not you. You keep the ones worth doing, assign them, do the work, and later compare the numbers from before and after.

Open **Actions** in the sidebar, under Overview. The page has five tabs: **Review**, **Tasks**, **Issues**, **Analysis** and **Impact**.

## Before you start

Run at least one check, or the list stays empty. The empty page offers **Run a site audit**, **Check schema markup** and **Track prompts**.

Reading and organizing actions needs no API key and spends no credits. A few steps do cost something, and each one says so below. Writing an article or a message draft with a model needs an OpenRouter key on self-hosted installs. An [analysis](#analysis) uses no credits and needs no model key. The [AI Agent](#ai-agent) uses credits on hosted OpenSEO and needs a model key on self-hosted installs.

Actions come from several places, for example:

- Content recommendations become Content, Optimize or Indexing actions.
- Schema recommendations become Schema actions.
- The newest completed site audit gives one Technical action per issue type and host, with up to 25 affected pages saved on it.
- Topics you accept in the [content studio](/docs/content-studio#plan) get a Content or Optimize action.
- Pages that AI answers cite, found to name a competitor but not you, become Outreach actions.
- Statements in AI answers that a [brand analysis](/docs/brand-analysis) found to contradict your own information become Facts actions, one per prompt and contradicted section.
- A growth [analysis](#analysis) you start can propose more, such as prompts where AI answers name a competitor and not you, or pages that lost search clicks.

You can also create actions yourself. The same problem on the same target is always one action, even when several sources report it. The list refreshes when you open it and once a day, and refreshing never spends credits. Findings that only an analysis reports change when you run the next one.

## Review

New findings arrive as proposals in **Review**, grouped by theme with the best opportunity first. Each one has **Keep** and **Dismiss**. **Show evidence** explains why it ranks where it does: demand, gap, business value and confidence, plus the supporting rows. A factor with no data reads "neutral value used". The ranking follows fixed rules, not a model.

To go through many at once, search or filter the list, then use **Keep all** or **Dismiss all** at the top. They act on the filtered list only, and dismissing asks you to confirm first. Each theme has the same pair of buttons.

The list starts in the recommended order. You can sort it by score, effort, detection date or title instead. The export menu saves every proposal that matches your filters as a CSV.

Keeping an action moves it to your task list as Open. Dismissing it hides it. A dismissed action comes back to Review if the problem it described was solved and then returns, or if its opportunity rises a level. A dismissed action that only an analysis reported as a drop or as bot errors returns only when its opportunity rises a level, because OpenSEO can't tell that those problems were solved.

## Tasks

**Tasks** lists the work you kept. Change the status, assignee and due date right in the row, or open an action for its reason, steps, targets, history and evidence.

An action moves through these statuses:

- **Open**, then **In progress**, then **Done**.
- **Measured** once its first impact comparison has results. See [Impact](#impact).
- **Dismissed** and **No longer applies**. The second means the problem is gone and nobody dismissed it.

Done, Measured and Dismissed actions can be reopened. The default list hides Dismissed actions, so pick that status to see them. The export menu saves every row that matches your filters as a CSV.

Select **Create action** to add your own: a title, a type, and optionally a reason, steps, an assignee, a due date, and targets such as a tracked prompt, page URLs or keywords. If an action has no targets, you can add them later when you edit it, unless another action already covers the same work. If the same work already exists, OpenSEO opens it instead of making a copy. Text you edit on an action stays yours when the list refreshes. Only people in your organization can be assignees on hosted installs.

## Issues

**Issues** shows what your newest completed audit found for each host: the issue, its severity, how many pages it affects and which action covers it. Expand a row to see the first 100 affected pages, or open the full audit.

## Analysis

An analysis looks across the data your project already has and proposes what to work on next.

1. Open the **Analysis** tab and select **Start analysis**.
2. Read the confirmation. It shows the cost, the data it will use, and the sources that are not set up with what each would add.
3. Select **Start analysis** again. You can leave the page while it runs.

Analyses are free and don't ask for a spending limit. Titles, reasons and the summary are standard English text from fixed rules, even if you have a model key. An analysis starts no checks and buys no data. It reads your saved results, plus Search Console and Google Analytics if you connected them.

It proposes work when it finds one of these:

| Data           | Proposes an action when                                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI visibility  | Over 28 days, a tracked competitor is mentioned in at least 2 answers to a prompt and you are in none, or your visibility or citation rate fell 20 points or more from the 28 days before |
| Search Console | A page averages position 4 to 20 with at least 50 impressions, lost at least 10 clicks and 30% of its clicks, or fell 5 or more positions                                                 |
| Rank tracking  | A keyword fell 5 or more positions compared with a check at least a week older, in a tracker for your own domain                                                                          |
| AI readiness   | A checked page fails a readiness check                                                                                                                                                    |
| AI traffic     | AI bots got 4xx or 5xx errors at least 3 times on a page in 28 days                                                                                                                       |
| Content topics | A topic you haven't decided on calls for a new or better page                                                                                                                             |

Search Console periods are 28 days and end three days ago, because its data arrives late. Google Analytics proposes nothing itself. How often a page brings key events affects its rank. Findings from site audits, schema, indexing, cited pages and brand analysis are already in your list, and the analysis ranks them with the rest.

### Read the result

From top to bottom, the result shows:

- A summary of how much data was used and where to start.
- Top steps, the best three of all your proposed, open and in-progress actions. They can include work you already kept.
- A table that ranks the actions and marks each one New, Returned or Already listed. Expand a row for its evidence.
- A **Data used and missing** list of all 12 sources, each marked Used, No data, Not set up or Could not be read.
- **Past analyses**, which lists the newest 200. You can't delete one.

An analysis adds at most 10 new or returned proposals. Proposals from earlier analyses that still wait in Review count toward the 10. Keep or dismiss them in **Review** as usual. Running it again on the same data adds no duplicates.

**Small sample** means fewer than 10 AI answers or fewer than 100 search impressions. OpenSEO still proposes the action but ranks it lower. If the project has no data at all, the analysis suggests what to connect or run first.

### If a run stops early

Only one analysis runs per project at a time. **Partial** means a data source could not be read. The rest of the result is usable, and **Run again** starts a new one. **Interrupted** means the run stopped. Select **Resume** to continue it, or **Start a new analysis**.

## Next steps

Open an action and its **Next step** panel offers the one thing to do next. Proposals have none until you keep them, and Other actions have none at all. What the step does depends on the type.

| Type      | Next step                                                                         | Cost                                                                                         |
| --------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Content   | **Start article** opens the writing wizard from the linked prompt, topic or title | Starting is free. Writing an article uses credits and one of your monthly articles on hosted |
| Optimize  | **Optimize page** rewrites a page you target                                      | Same as Content                                                                              |
| Technical | Lists the affected pages and **Re-check**                                         | Free                                                                                         |
| Schema    | **Open in Schema** or **Generate markup**, then **Re-check**                      | Free. Hosted may use credits when a page needs JavaScript rendering                          |
| Indexing  | **Submit for indexing**                                                           | Free                                                                                         |
| Facts     | Shows the statement, the answer it comes from and the sources that answer cites   | Free                                                                                         |
| Outreach  | A message you copy and send                                                       | Template is free, a model draft is paid                                                      |

Starting a Content, Optimize or Indexing step moves an Open action to In progress. Without a model key the article buttons are disabled, with a link to set one up.

Technical and Schema actions that come only from an analysis can have a **Re-check** too. Technical ones that come from an AI readiness check are re-checked page by page, free. Schema ones use the schema page check, which asks first because it may use credits. Some have none: crawl access, bot errors, more than 50 pages, a site with 500 or more checked pages, and Schema actions that span several pages. The step says what to do instead.

### Technical re-check

**Re-check** fetches the affected pages again, up to 50, in the background. If every page passes, the action becomes Done. If some still fail you see "Still detected on N pages" and the status stays as it was. It also stays when a page can't be read, and the panel says why. A page that now redirects, needs JavaScript, is too large to read in full, or where the check no longer applies counts as unreadable. For a broken or error page a redirect to a working page counts as fixed, and a large page is still read.

A re-check can confirm missing or badly sized titles and meta descriptions, H1 and heading problems, thin content, images without alt text, noindex and canonical problems, and broken or error pages. It can also confirm AI readiness issues other than crawl access, without rendering JavaScript. It cannot confirm other issue types, actions with more than 50 pages, or an audit that had to render JavaScript. For those you see "A single page check can't confirm this one. Fix it, then run a new site audit."

### Schema

Marking a Schema action done means the markup is deployed and waiting for a check, and it starts no check. That differs from **Mark deployed** on the Schema page, which re-checks the page at once. To confirm a Schema action, use its **Re-check**, which asks "Re-check this page?" first. A page that redirects to another page can't be checked, so the action stays as it was.

### Indexing

**Submit for indexing** lists every URL before sending, up to 25 at a time. It uses IndexNow, which Bing and others read and Google does not, and inspects published articles in Search Console. See [Content Studio](/docs/content-studio#publish-and-index).

### Facts

A Facts action from a brand analysis shows the exact statement, its answer and sources, and the section of your information it conflicts with. Check which side is right first, because your own information may be out of date. Then correct the pages the answer cites and mark the action done.

If a newer analysis that checked statements no longer reports this one, a proposal becomes **No longer applies** and a kept action stays. The analysis reads only a few sentences of each answer, so silence doesn't prove a correction.

For a Facts action you create yourself, the step shows the latest stored answer to the linked prompt that names your brand.

### Outreach

An Outreach action appears when AI answers cite a listicle or directory page that names one of your tracked competitors and leaves you out. The panel shows the page, the competitors, the answers that cite it and a message to send to the page's owner. The evidence lists up to three of those answers, the newest per prompt and engine.

The message starts from a template, in Polish for Polish projects and English otherwise. Edit it, then **Save draft** or **Copy message**. OpenSEO never sends the message for you.

**Write a draft with a model** is optional and costs credits. The confirmation shows the upper cost, a few cents or up to 80 credits on hosted, and says the new draft replaces the current one. You pay for what the call uses, even if the result is unusable, and it is not retried. The model sees your brand, the page's URL, title and domain, your competitors and your business overview. It does not see the page's text. Without a model key, the panel says so and links to the setup. With a custom `OPENROUTER_BASE_URL`, it says a written draft is not available. The template works either way.

Which pages count as Outreach candidates comes from the brand check. It reads each cited page for your brand name and links. See [Brand check for cited pages](/docs/ai-visibility#brand-check-for-cited-pages).

## What happens automatically

OpenSEO closes actions that solve themselves, but only when the data shows the problem is gone.

- A proposal whose problem is gone becomes **No longer applies**.
- An action you kept becomes Done, labelled "Resolved automatically", when the work shows up: a linked article was published, the URL was submitted or indexed, the revision was published, a later check finds your brand on the cited page, or a later analysis measured the target as healthy. An Optimize action stays open while an analysis still reports another problem of the page, such as a drop in clicks.
- A kept action is not completed just because a source stopped reporting it. It shows "No longer reported" and waits for you. An audit only counts as proof when it read the whole site, so an audit that stopped early or hit blocked or failing pages proves nothing.
- A Done or Measured action returns to Open if its problem was truly solved and then found again. This also holds for what an analysis reported, once a later analysis measured the target as healthy and then finds the problem again. Drops in positions, clicks, visibility or citations, and bot errors, are never counted as solved, so those actions stay done.
- If a later analysis read the source in full and no longer finds a drop or bot errors, the proposal becomes **No longer applies** and a kept action shows "No longer reported". A missing drop may only have left the comparison window, so it proves nothing. The same holds for a kept Content action, which completes when its article is published.
- Any other kept action that only an analysis reported completes itself when a later analysis read the source in full and measured the target as healthy, for example a page back above the striking-distance range. A failed, skipped or partly read analysis proves nothing. Suggestions to connect or run a data source close when a later analysis finds that source set up.
- Dismissing or finishing a content or schema action here updates the matching recommendation, and the other way round.
- If no answer cites an Outreach page for 90 days, an unkept proposal is withdrawn. A kept one stays.

## Impact

When an action becomes Done, OpenSEO records where its target stood that day, so you can compare later. The target is a tracked prompt, a page or a keyword, and an action without one has nothing to measure and is listed as Not enough data.

**Impact** compares equal periods before and after the completion day, at checkpoints of 2, 4 and 8 weeks. Take a page you fixed on 3 March. The 4-week checkpoint compares the 28 days ending 3 March with the 28 days after it. OpenSEO fills it in one day after the window closes for prompts and keywords, and four days after for pages, because Search Console data arrives late. The checks run daily, spend no credits and start no paid collection.

What gets compared depends on the target:

| Target  | Compared                                        | Needs                                                                                   |
| ------- | ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| Prompt  | AI citation rate and AI visibility              | At least 3 answers on each side, only from AI engines that answered in both periods     |
| Page    | Search clicks, impressions and average position | Search Console connected, and at least 50 impressions on one side                       |
| Keyword | Tracked rank                                    | At least one rank check on each side, in the rank tracker for your project's own domain |

Each checkpoint is Pending until its due date, then Compared or Not enough data. A Not enough data row says why, for example "Too few search impressions", "Search Console not connected or not reachable" or "The prompt names your brand", because a prompt that names your brand has no visibility value. The first Compared checkpoint moves an action from Done to Measured. If you reopen and finish an action again, new starting values are recorded and the old ones show as "Earlier completion".

Reading the numbers:

- Missing values read "no data", "not found" or "no impressions", never 0. A Compared row can still lack a change figure.
- Lower is better for position and rank.
- "provisional" marks Search Console starting values from a completion day under 3 days old.
- A page checkpoint due while Search Console is not connected closes for good, and connecting later does not reopen it. Other Search Console failures retry daily for a week.
- The change shown is the change after the action, over equal periods. Other changes, such as seasonality, a core update or another page edit, can move the same numbers, so the figure doesn't prove that the action caused the change.

## AI Agent

The AI Agent is a chat inside OpenSEO that works on the current project. Open **AI Agent** in the sidebar, under Overview. It can read your data and actions, look up keywords, competitors and backlinks, read web pages, and add or change actions once you approve.

If an analysis finished after your last chat, the AI Agent offers to discuss it when you open it from the sidebar. Nothing is created until you choose. You can also open a completed or partial analysis and select **Discuss in AI Agent**. A new chat opens with the summary, up to 20 ranked actions, and the data used and missing. For findings from tracked answers it also gives the number of answers, the engines and the period. Opening it costs nothing, and each click starts another chat.

### Approve or decline

The chat shows a card before it adds or changes an action, dismisses a schema recommendation, runs an action's next step, or starts or schedules a larger check such as a site audit, website audit, rank check, AI visibility check or brand analysis. The card says what will happen and what it costs. Nothing runs until you select **Approve**. **Decline** cancels the request.

- OpenSEO works out the effect and cost on the card. The model doesn't write them.
- Some work has no estimate up front. The card then explains how it is billed.
- One approval covers the one request on the card. If that request turns on a schedule, its checks repeat and cost until you pause them.
- A [website audit](/docs/site-audits#website-audit-report) has one card for everything it collects, including its one-time AI visibility check and the brand analysis that follows. After it saves the report, the chat offers to add the top priorities as actions. It adds them only if you say yes, and each has its own card.
- You can't send a message while a card waits.
- If an approved request is cut off, check whether it ran before you ask again.

Some things run without a card. Lookups such as keyword data, search results, backlinks and Maps rank grids run right away and use credits. The chat can also update project context, save and remove keywords, remove or pin tracked keywords, and change a prompt's rating.

### What it can't do

It can save [reports](/docs/reports) in Markdown but can't share them. It can't write or optimize articles, build content topics, or read the content plan or Impact. Use those pages, or [connect your own assistant](/docs/mcp).

### Cost and history

On hosted OpenSEO every reply uses credits for the model, on top of any lookups. On self-hosted installs your own providers bill you. Chats belong to one project, and only you see yours. **Archive chat** hides a chat and keeps its messages, and you can't bring it back.

## Use it from an AI assistant

An assistant connected over MCP can list and read actions, create and update them, run a next step, run and read an analysis, and read Impact. See [MCP tools](/docs/mcp-tools). It can save an Outreach draft you wrote together, but it cannot run the paid model draft or the brand check.

## Self-hosting

The page itself works without keys. Writing articles and model drafts need `OPENROUTER_API_KEY` and are billed to your own provider account. Model drafts are unavailable with a custom `OPENROUTER_BASE_URL`, because OpenSEO can't cap the price there. The AI Agent also needs `OPENROUTER_API_KEY`, and it works with a custom base URL. On Every App, the gateway's model access replaces the key. The checks that feed the list, such as prompt tracking and rank tracking, need their own keys. Impact for pages needs Search Console.

## Related pages

- [Content Studio](/docs/content-studio)
- [AI visibility](/docs/ai-visibility)
- [Schema markup](/docs/schema-markup)
- [Site audits](/docs/site-audits)
