---
title: "Content Studio"
description: "Group your keywords into topics, schedule them in a dated plan, write articles that target the prompts you track, check them against SEO and readability rules, then publish, request indexing and count the AI citations they earn."
---

The content studio turns your keywords and gaps in your AI visibility into articles. It groups keywords into topics, puts the topics you accept on a dated plan, and writes a draft for each one. You can also start from a prompt you track or a title of your own. After you publish an article on your site, the studio requests indexing and counts how often AI answers cite the page.

Open **Content** in the sidebar, under Build visibility. The page needs a project with a website. It has five tabs: **Overview**, **Topics**, **Plan**, **Library** and **Templates**, and it opens on Library.

A typical route is to build topics, accept the ones worth writing, let the plan give them dates, write each article from its topic's brief, then publish and request indexing. Each step is optional, so you can also skip straight to a single article.

## Before you start

- Track some prompts in [AI visibility](/docs/ai-visibility). Recommendations and the "monitored prompt" option work from those prompts.
- Add your facts to the [knowledge base](/docs/knowledge-base): pricing, case studies, the services you offer and who you serve. The article only cites the documents you select, so an empty knowledge base gives you a general article.
- Self-hosted OpenSEO needs an OpenRouter API key to write articles. Without one, the content page still loads but the **New article** options and the **Write** and **Optimize** actions, including **Write** in Topics and Plan, are disabled. Topics, the plan and the calendar still work.

## Start an article

Select **New article** and pick one of three options:

- **Write for a monitored prompt** (recommended): choose one of your tracked prompts. The prompt becomes the article's title and its target.
- **Write from your own title**: type a title of up to 200 characters. OpenSEO suggests a buyer prompt for it. On the Prompt step, **Accept and track** adds that prompt to AI visibility tracking and links it to the article, so you can see whether the article earns citations. Scheduled checks for the new prompt use credits.
- **Optimize existing**: paste up to 50,000 characters of text, enter a page URL, or upload a PDF, DOCX, TXT, MD or HTML file of up to 10 MB. OpenSEO revises the text against the readiness checks.

Each option creates the article and opens the wizard.

## The wizard

The wizard has five steps. You can jump between them at any time, and every step except the last one is optional.

1. **Prompt** shows the prompt the article targets. For an optimize item it shows how many article checks the original passes today.
2. **Knowledge** lists your knowledge documents. Select the ones the article may use, or continue without any. The **Brand input** card shows the company name and description every article is written from; **Edit** opens your company profile. A coverage bar shows which of five kinds of material your selection includes (hard numbers, case studies, service scope and audience, source URLs, differentiators). Each selected document counts up to 4,000 characters toward your per-article limit.
3. **Style** sets the article type: **Expert guide** (the default), **How-to**, **Comparison**, **FAQ answer** or **Case study**. The **Templates** tab on the content page describes each one.
4. **Brief** is the outline the article is written from. It starts with the title, target prompt, style hints and selected sources. An article started from a topic begins with that topic's brief. Edit anything; OpenSEO keeps your saved brief and never overwrites it. An optimize item started from a topic shows the topic's brief read-only and uses it for the revision.
5. **Article** is where you generate, review and edit the result.

## Generate and review

On the Article step, select **Generate article** (or **Generate revision** for an optimize item). Writing can take a minute and runs in the background, so you can leave the page. On hosted OpenSEO a line under the button shows how many articles you have written this month and when the allowance resets, and the estimated credits for the article appear next to the button.

OpenSEO writes from your brief, the selected documents, your project context and your company profile, in the language of your AI visibility tracker, or of your project if you have no tracker. It is told not to invent statistics, prices, customers or quotes.

When the draft is written, OpenSEO runs the [article check](#check-an-article) on it. If any rule is red, the model gets one revision round that sees only the article and the red rules. The revision is used only if it has no more red rules than the draft, keeps every source and every number the draft had, and adds no new number and no unsupported paragraph. Otherwise the draft stays. The editor header says what happened, for example "Revised for SEO: 3 red rules → 1", "SEO revision not used, first draft kept" or "SEO revision skipped, not enough credits". A skipped or failed round never stops the article from being saved. Optimize items don't get this round, since they already get their own revision.

Any paragraph that none of your selected documents backs is highlighted in the preview, and the header counts how many passages need a source. In the Markdown these passages are wrapped in `<mark data-unverified>` tags, which most CMSs show as a highlight. Add a source or rewrite each one, and resolve every highlighted passage before you publish.

- **Edit** lets you change the Markdown and save it as a new version.
- **Regenerate** writes a new version after you confirm. It uses credits and one article from your monthly allowance.
- **Version history** lists the article's versions once there are two or more. Your own pasted, imported or uploaded text is listed as **Original**, so you can go back to it after editing. When the revision round was used, the first draft stays in the history as **Generated** and the revision is **Revised**. Select **View** to preview an earlier one and **Restore this version** to make it current again. Restoring saves it as a new version, so nothing is lost.
- **Mark ready** moves a draft to Ready.

If a generation fails, the step says the last attempt didn't finish and, where it can, why (for example, too many requests or not enough credits). Nothing from the failed attempt is kept, your earlier versions stay, and the article doesn't count against your allowance. Select **Retry** to try again.

### Optimize an existing page

An optimize item changes only the parts of your text that a failing readiness check needs, such as a heading, the intro or an added list, and keeps everything else exactly as you wrote it. If the result would have fewer than 85% of the original's words, it is not saved and your original stays the current version. The Article step shows how many of the structure and style checks pass before and after the revision, and lists every change with the check it addresses. Select **Show before and after** to compare the text. Schema, crawl and authority checks need the live page, so use **Check the live page** to run them in [AI readiness](/docs/ai-readiness).

## Check an article

Every article, whether OpenSEO wrote it, you pasted it, imported it from a URL or uploaded a file, is checked against 16 SEO rules and 5 readability rules. The check sits next to the text on the Article step, in both Preview and Edit. It runs in your browser about half a second after you stop typing, is free and saves nothing. Your own pasted, imported or uploaded article gets the check and the SEO settings right away, before any revision: its text stays as you gave it until you change it, you can edit and save it, mark it ready or publish it, and you can set the focus keyphrase and the other SEO fields. A revision, if you ask for one, starts from your latest saved version. An AI assistant can check it with `check_article`.

Each rule is green, orange or red, or not available when it can't be measured. Problems (red) and improvements (orange) are open; good and not-available rules are folded away. Each rule shows a hint, the measured value and the target. Select **Paragraph N** to jump to that paragraph in the editor. The SEO and readability groups each get a score: **Good** when nothing is red and at most 2 rules are orange, **Poor** with 3 or more red rules, and **Fair** otherwise.

### SEO settings

Above the check, **SEO settings** hold what the SEO rules check against. The check follows these fields as you type. Select **Save SEO settings** to store them and update the stored scores.

- **Focus keyphrase**: the search phrase the article targets. Without one, keyphrase rules show "Set a focus keyphrase". When none is set, OpenSEO suggests up to 5 of your project's keywords that already appear in the text, highest search volume first. An optimize item without a keyphrase shows them above the check as buttons.
- **Synonyms**: up to 5, comma-separated. They count in the introduction, subheadings, meta description and image alt text, but not for density, the title or the slug.
- **SEO title** (up to 200 characters) and **Meta description** (up to 320), each with a character count. Without an SEO title, the article title is checked.
- **Slug**: letters, digits and single hyphens, up to 100 characters. Without a slug, the field suggests one from the SEO title or title.

An article imported from a URL starts with the page's title as its SEO title, its meta description, and a slug from the last part of the URL path. Pasted and uploaded text is kept as you gave it. An article started from a topic title or a topic's action gets the topic's keyword as its focus keyphrase.

### The rules

The keyphrase matches in any word form, so "butów do biegania" counts for "buty do biegania" and "running shoe" for "running shoes". The words must appear in order, inside one sentence, with at most two other words between them.

| Rule                       | Green when                                                                  |
| -------------------------- | --------------------------------------------------------------------------- |
| Keyphrase in title         | It appears in the first half of the SEO title                               |
| Keyphrase in introduction  | It appears in the first paragraph                                           |
| Keyphrase in subheadings   | 30–75% of the H2 and H3 subheadings contain it (needs at least 2)           |
| Keyphrase density          | 0.5–3% of the words                                                         |
| Density per paragraph      | No paragraph of 50 words or more is above 4%                                |
| Keyphrase in slug          | The slug has every main word of the keyphrase                               |
| Keyphrase in meta desc.    | The meta description contains it                                            |
| Meta description length    | 120–156 characters                                                          |
| SEO title length           | 30–60 characters                                                            |
| Text length                | At least 300 words                                                          |
| Image alt text             | Every image has alt text                                                    |
| Keyphrase in image alt     | At least one alt contains it (30–70% of alts with 5 or more images)         |
| Internal links             | At least one link to your project's domain, a subdomain or a relative path  |
| Outbound links             | At least one link to another site                                           |
| Links per paragraph        | No paragraph has more than 3 links                                          |
| Previously used keyphrase  | No other article in the project uses the same keyphrase; the hint links to those articles. Checked once you save the keyphrase |
| Sentence length            | At most 25% of sentences are over 20 words                                  |
| Paragraph length           | No paragraph is over 150 words                                              |
| Subheading distribution    | No stretch of more than 300 words without a subheading                      |
| Passive voice              | At most 10% of sentences                                                    |
| Transition words           | At least 30% of sentences contain one                                       |

The checker reads the project's language. Polish and English get full support. In other languages, word forms match by their first 5 letters, and passive voice and transition words show as not available. Under 100 words, the density, subheading, sentence, passive and transition rules say the text is too short. Hints are in English.

The library shows each article's two scores as colored dots. The **Needs work** filter lists articles with either score Fair or Poor, and the CSV export includes both scores. Scores are stored whenever an article is saved, and an article without one is scored when you open it.

## Publish and index

OpenSEO doesn't post to your site. Use **Copy** or **Download** in the editor to get the Markdown, with the highlight tags already removed. Paste it into your CMS, publish it, then select **Publish…** and paste the live URL. That marks the article as published, and from then on any AI answer that cites the URL counts toward it.

**Request indexing** sends published URLs to Bing and the other IndexNow search engines. Google doesn't use IndexNow. URLs outside your project's domain are skipped, and your site must host the project's IndexNow key file. If [Search Console](/docs/google-integrations) is connected, OpenSEO then inspects each URL and records whether Google has indexed it. Without Search Console the state stays **Submitted**.

You can request indexing from the Article step, from a row's menu in the library, or for up to 25 selected rows at once.

## Overview

The **Overview** tab shows how your published articles do in Google, and where the plan stands. It reads from [Search Console](/docs/google-integrations).

- **Impressions** counts impressions across all your published articles for the last 3, 6 or 12 months (6 by default). The most recent day shown is at least three days ago.
- **Plan results** counts every planned article today by status: Planned, Writing, Ready, Published and Dropped. The month range doesn't apply to it.
- **Best pages** lists up to 10 of your published articles by impressions, with clicks and average position.

You see "No data" when Search Console isn't connected or can't be read, when no article is published yet, or when the pages had no impressions. That means the value is unknown, not zero. OpenSEO reads up to 25,000 pages from Search Console, so on a very large site some small pages can be missing.

## Topics

The **Topics** tab groups your keywords into topics, one per page to write or improve. The keywords include your Search Console queries, saved keywords, Prompt Research keywords and competitor keywords. Each topic has a recommendation (new page, optimize or skip), a score and the sources behind it.

### Build topics

Select **Build topics** (later **Rebuild topics**). The dialog shows the highest cost the build can reach, the competitors it will use, how keywords will be grouped and anything that is missing. A build that costs nothing says so. If the price has gone up since you opened the dialog, you see the new price and nothing starts until you confirm again. Only one build runs per project at a time.

- Keyword data from the last 30 days is not bought again.
- A build uses up to 1,000 Search Console queries, the first 5 competitors with up to 200 keywords each, and keeps at most 2,000 keywords per project. Saved keywords and those you add yourself don't count towards the 2,000.
- Volumes and competitor keywords need the keyword data provider, and competitor keywords also need a supported market.
- Grouping with a language model needs an OpenRouter key without a custom base URL. Without one the badge reads "Simple grouping".
- If a build runs into the cost limit, runs out of credits, or a data source or the grouping model fails, the results so far are kept, with a note saying why it stopped.

On hosted OpenSEO a build is refused only if your balance is already used up, and it stops when credits run out.

### Read the table

Topics are scored for the market shown in the badge. The table shows the topic's score and recommendation, estimated volume, difficulty and intent, your Search Console position, and the dates of the demand sources behind it. A model never supplies volume, difficulty or position.

- **Refresh Search Console data** is free. Choose the last 28, 90 or 180 days (90 by default) to see where your own pages compete for the same query. It adds no keywords and is unavailable while a build runs.
- The recommendation says why. "You have a page for this topic" and "Several of your pages compete for these keywords" point to **Optimize**. "Your page already ranks well" (position 3 or better, with no competing pages of yours) points to **Skip**. "No page of yours covers this topic" points to **New page**. "Your pages could not be checked" means Search Console data was missing.
- You can search, filter and export the table as CSV.

"No data" means a value is unknown, not zero. Such rows sort last and are empty in the CSV. Estimated volume and Search Console numbers are never added together.

### Shape your topics

Open a topic to read its brief and to change it. Later builds keep your decisions.

- **Pin** a topic to keep it as it is. Later builds can still add keywords to it. **Reject** hides it, and **Restore** brings it back.
- **Rename** a topic (up to 120 characters).
- **Merge** two topics into one. A merge is final. An accepted topic merges only into another accepted topic.
- **Split or move** keywords, up to 90 at a time, into an existing topic, a new topic or the set-aside list.
- Keywords about brands or outside your offer are set aside below the table, with the reason: competitor brand, your brand, off your offer, or set aside by you. Use **Recover** to put one back.
- **Accept** marks a topic as one you will write. Select several rows to accept up to 40 at once. **Un-accept** takes it back.

### Titles from search demand

The topic sheet's **Titles** block suggests up to 3 article titles. Each one is built around one of the topic's most searched keywords in your project's market, and shows that keyword with its monthly volume. Without volumes, Search Console impressions set the order and the block says so. A keyword made of the same words as one already chosen, like "running shoe" after "running shoes", is skipped.

The titles come from fixed templates in Polish and English. A keyword that starts with a question word, like "how" or "jak", stays a question. Other languages use the keyword itself, and a title over 60 characters is just the keyword. They use keyword data the project already has, so they buy nothing and cost no credits.

**Write this** creates an article with that title, the keyword as its focus keyphrase and the topic's brief, and opens it at the Brief step. Creating it is free; you pay when you generate it.

**Polish with AI** appears when a language model is set up. It asks a model to rewrite the three titles from the topic, its keywords, your business overview and up to 5 competitor names. The confirmation shows the most it can cost. A rewritten title is kept only if it still contains its keyword in some form, is at most 60 characters and adds no number that isn't in the keyword or topic. Otherwise the template title stays. Kept rewrites carry a **Polished** label. Nothing is saved until you select **Write this**. On self-hosted OpenSEO, polishing needs an OpenRouter key without a custom base URL.

## Plan

Accepting a topic puts it on the **Plan** tab and creates one [action](/docs/actions) for it, a Content action for a new page or an Optimize action for an existing one. If an action for the same work already exists, the topic links to it and the action keeps its status, except that a proposal becomes Open. If you merged another topic into this one and that topic has the only action, it is linked too. If that page's action already belongs to another topic, the accept is refused. Merge the two topics instead.

The plan shows as a **Calendar** by month, with how many articles fit each month, or as a **List**. Set **Articles per month** from 1 to 60 (4 by default). OpenSEO schedules the highest-scoring topics first and spreads them evenly from today. It recalculates the dates when you accept, un-accept or merge a topic, change the capacity, build topics or refresh Search Console data. Dates you set yourself, and items already started, stay where they are.

Set an author and a due date in place, and search or filter the plan by status or author. You can export it as CSV.

| Status    | Meaning                                         |
| --------- | ----------------------------------------------- |
| Planned   | Accepted and not started                        |
| Writing   | An article exists, or the action is in progress |
| Ready     | The article is marked Ready                     |
| Published | The article is live, or the action is done      |
| Dropped   | The action was dismissed. The date is freed up  |

**Write** (on a topic or a plan row) creates the article and opens the wizard at the Brief step, already filled from the topic: its keywords, search intent, related prompts, question keywords and knowledge excerpts. Sections with nothing to show read "None found.". Creating the article uses no credits. Credits are used when you generate it. Without a model key on a self-hosted install, **Write** is unavailable and shows a link to the setup. Once an article exists the button reads **Open article**, which needs no key.

Publishing an article completes its action, and taking it back to draft reopens it. **Remove** drops a topic's date and author but keeps its action and any article already started. Accepting the topic again links the same action.

## Library

The **Library** tab shows how your articles are doing.

- **Progress banner:** four steps, Generate, Publish, Index and Track citations, with your current step highlighted.
- **Chart:** articles written, published and indexed per month over the last 3, 6 or 12 months, and the indexation rate (indexed articles divided by published ones).
- **Recommendations:** what to do next, grouped into tabs. You can search and export them as CSV.
- **Articles:** every article with its status, author, publication URL, indexing state and citation count. Filter by status or indexing state, search titles and prompts, and export as CSV.

### Recommendations

| Type     | When it appears                                                                                                                                                                                           | Action                         |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Write    | A tracked prompt rated Medium priority or higher in [Prompt Intelligence](/docs/prompt-intelligence) has no article yet, or you selected **Write for this gap** in [Brand analysis](/docs/brand-analysis) | **Write** starts one           |
| Publish  | An article is Ready but has no URL                                                                                                                                                                        | **Mark published…**            |
| Index    | A published article hasn't been submitted, or Search Console reports it as not indexed                                                                                                                    | **Request indexing**           |
| Optimize | An article was published more than 4 weeks ago and no tracked AI answer cites it                                                                                                                          | **Optimize** starts a revision |
| Sponsor  | [AI ads](/docs/ai-ads) were collected for a tracked prompt and none were shown. This is for information only                                                                                              | **See AI ads**                 |

Each row's menu has **Mark done** and **Dismiss**. A closed row stays closed while the problem persists, and can come back if the problem was solved and appears again. The same items appear in [Actions](/docs/actions).

Recommendations update after each AI visibility check, brand analysis, schema check and article generation, and when you change an article. An optimize revision started from a recommendation keeps the original's prompt and URL, so its citations carry over and the recommendation closes.

### Article statuses

- **Brief:** created but not written yet.
- **Draft:** written. Generating again sets the article back to Draft.
- **Ready:** you selected **Mark ready**.
- **Published:** you added the live URL.
- **Tracked:** set automatically once a tracked AI answer cites the URL, or once the article targets a prompt and Google has indexed it.

Citations count each time the published URL appears as a source in your project's tracked AI answers.

## Credits and limits

On hosted OpenSEO, writing and optimizing articles (including the revision round), polishing titles, and suggesting a prompt for your own title, are billed as used under **Content Generation**. You need enough credits for one model call to start a generation; the revision round runs only if your credits still cover another call. The article check and the template titles are free. Building topics is billed under **Content Topics**, and the dialog shows the most it can cost before you confirm. Refreshing Search Console data, accepting topics and planning are free.

Each generation, including a regeneration, also uses one article from your monthly allowance: 5 on Free and Base, 25 on Pro and 100 on Agency. The allowance is shared across your organization and resets on the 1st of each month (UTC). One article can draw on 60,000 characters of knowledge on Free and Base, 120,000 on Pro and 200,000 on Agency. See [Plans, credits and billing](/docs/billing).

Self-hosted OpenSEO has no allowance or knowledge limit. Usage is billed by OpenRouter to your own key.

## Use it from an AI assistant

The [MCP server](/docs/mcp) has these content tools:

- `get_content_recommendations` lists the open recommendations.
- `list_content_items` lists the project's articles with their status, generation status and publication URL.
- `generate_article` writes an article for a tracked prompt or a title, optionally from chosen knowledge documents and a style. It can also take a title from `suggest_article_titles` with its `topicId` and `keyword`, which links the article to the topic, gives it the topic's brief and sets the keyword as its focus keyphrase. It returns the estimated credits (empty when self-hosted), runs in the background and uses credits and allowance like the app. If a check refuses the request, nothing is created.
- `get_content_item` returns an article's status, why its last generation failed if it did, its citation count, the latest Markdown, and its SEO fields and scores.
- `update_content_item` saves an edited version, or changes an article's status, for example to published with its publication URL. It also sets the focus keyphrase, synonyms, SEO title, meta description and slug; an empty value clears one. It returns the SEO fields and both scores.
- `check_article` runs the article check on an article by `itemId`, or on Markdown passed as `text` with an optional keyphrase, synonyms, title, meta description, slug and language. It returns every rule with its color and hint, and both scores. It is free and saves nothing. An agent can fix the article with `update_content_item` and check again until the rules are green.
- `request_content_indexing` sends published items to IndexNow and Search Console inspection. It is free.
- `optimize_content` creates an optimize draft from a page URL or pasted text and generates it. It uses credits and one article from your monthly allowance, like `generate_article`.
- `accept_proposed_prompt` adds an article's proposed prompt to AI visibility tracking. If you have no tracker it creates one with weekly paid checks.
- `build_content_topics` builds topics. Call it without `maxCostUsd` for the cost estimate, then pass that cost as `maxCostUsd` to start. It is refused if the cost rose or a build is already running, runs in the background and uses credits.
- `get_content_topics` lists topics with their score, recommendation and sources. It is free.
- `suggest_article_titles` returns up to 3 titles for a topic with their keyword and volume. It is free. With `polish: true` it returns the most polishing can cost, and with `polish: true` and `confirm: true` it rewrites them with a model, which uses credits. Pass a title with its keyword and the `topicId` to `generate_article` to write it.
- `update_content_topic` pins, rejects, renames, merges, splits and accepts topics, moves a plan date, and sets the monthly capacity. It is free.
- `get_content_plan` returns the dated plan for a date range. It is free.

To write a planned topic, call `generate_article` with the topic's action as `actionId`. The article is linked to the action and gets the topic's brief, like **Write** in the app. For an action that improves a page, use `optimize_content` with `actionId`. If a check refuses the request after the article was created, the empty article stays with the action, and the same call continues it. Without `actionId`, pass `topicId` and `keyword` with the title to link the article to the topic.
