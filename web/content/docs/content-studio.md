---
title: "Content Studio"
description: "Write articles that target the prompts you track, ground them in your own documents, then publish, request indexing and count the AI citations they earn."
---

The content studio turns gaps in your AI visibility into articles. You pick a prompt you track (or a title of your own), choose which knowledge documents the article may use, and OpenSEO writes a draft. After you publish it on your site, the studio requests indexing and counts how often AI answers cite the page.

Open **Content** in the sidebar, under Build visibility. The page needs a project with a website.

## Before you start

- Track some prompts in [AI visibility](/docs/ai-visibility). Recommendations and the "monitored prompt" option work from those prompts.
- Add your facts to the [knowledge base](/docs/knowledge-base): pricing, case studies, the services you offer and who you serve. The article only cites the documents you select, so an empty knowledge base gives you a general article.
- Self-hosted OpenSEO needs an OpenRouter API key to write articles. Without one, the content page still loads but the **New article** options and the **Write** and **Optimize** actions are disabled.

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
4. **Brief** is the outline the article is written from. It starts with the title, target prompt, style hints and selected sources. Edit anything; OpenSEO keeps your saved brief and never overwrites it.
5. **Article** is where you generate, review and edit the result.

## Generate and review

On the Article step, select **Generate article** (or **Generate revision** for an optimize item). Writing can take a minute and runs in the background, so you can leave the page. On hosted OpenSEO a line under the button shows how many articles you have written this month and when the allowance resets, and the estimated credits for the article appear next to the button.

OpenSEO writes from your brief, the selected documents, your project context and your company profile, in the language of your AI visibility tracker. It is told not to invent statistics, prices, customers or quotes.

Any paragraph that none of your selected documents backs is highlighted in the preview, and the header counts how many passages need a source. In the Markdown these passages are wrapped in `<mark data-unverified>` tags, which most CMSs show as a highlight. Add a source or rewrite each one, and resolve every highlighted passage before you publish.

- **Edit** lets you change the Markdown and save it as a new version.
- **Regenerate** writes a new version after you confirm. It uses credits and one article from your monthly allowance.
- **Version history** lists the generated and edited versions once there are two or more. Select **View** to preview an earlier one and **Restore this version** to make it current again. Restoring saves it as a new version, so nothing is lost.
- **Mark ready** moves a draft to Ready.

If a generation fails, the step says the last attempt didn't finish and, where it can, why (for example, too many requests or not enough credits). Nothing from the failed attempt is kept, your earlier versions stay, and the article doesn't count against your allowance. Select **Retry** to try again.

### Optimize an existing page

An optimize item rewrites the original to pass more readiness checks while keeping its facts, structure and voice. The Article step shows how many of the structure and style checks pass before and after the revision, and lists every change with the check it addresses. Select **Show before and after** to compare the text. Schema, crawl and authority checks need the live page, so use **Check the live page** to run them in [AI readiness](/docs/ai-readiness).

## Publish and index

OpenSEO doesn't post to your site. Use **Copy** or **Download** in the editor to get the Markdown, with the highlight tags already removed. Paste it into your CMS, publish it, then select **Publish…** and paste the live URL. That marks the article as published, and from then on any AI answer that cites the URL counts toward it.

**Request indexing** sends published URLs to Bing and the other IndexNow search engines. Google doesn't use IndexNow. URLs outside your project's domain are skipped, and your site must host the project's IndexNow key file. If [Search Console](/docs/google-integrations) is connected, OpenSEO then inspects each URL and records whether Google has indexed it. Without Search Console the state stays **Submitted**.

You can request indexing from the Article step, from a row's menu in the library, or for up to 25 selected rows at once.

## Topics

The **Topics** tab groups your Search Console queries, saved keywords and competitor keywords into topics, one per page to write or improve. Each topic has a recommendation (new page, optimize or skip), a score and the sources behind it.

- **Build topics** shows the highest possible cost first and starts only after you confirm. Keyword data from the last 30 days is not bought again.
- **Refresh Search Console data** is free. Choose the last 28, 90 or 180 days to see where your own pages compete for the same query.
- Open a topic to pin, reject, rename, merge or split it, to move its keywords, and to read its brief. Later builds keep your decisions. A merge is final.
- Keywords about brands or outside your offer are set aside below the table, with the reason. You can recover them.

"No data" means a value is unknown, not zero. Estimated volume and Search Console numbers are never added together.

## Library

The **Library** tab shows how your articles are doing.

- **Progress banner:** four steps, Generate, Publish, Index and Track citations, with your current step highlighted.
- **Chart:** articles written, published and indexed per month over the last 3, 6 or 12 months, and the indexation rate (indexed articles divided by published ones).
- **Recommendations:** what to do next, grouped into tabs. You can search and export them as CSV.
- **Articles:** every article with its status, author, publication URL, indexing state and citation count. Filter by status or indexing state, search titles and prompts, and export as CSV.

### Recommendations

| Type     | When it appears                                                                                                         | Action                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Write    | A tracked prompt rated Medium priority or higher in [Prompt Intelligence](/docs/prompt-intelligence) has no article yet, or you selected **Write for this gap** in [Brand analysis](/docs/brand-analysis) | **Write** starts one           |
| Publish  | An article is Ready but has no URL                                                                                      | **Mark published…**            |
| Index    | A published article hasn't been submitted, or Search Console reports it as not indexed                                  | **Request indexing**           |
| Optimize | An article was published more than 4 weeks ago and no tracked AI answer cites it                                        | **Optimize** starts a revision |
| Sponsor  | [AI ads](/docs/ai-ads) were collected for a tracked prompt and none were shown. This is for information only            | **See AI ads**                 |

Recommendations update after each AI visibility check, brand analysis, schema check and article generation, and when you change an article. An optimize revision started from a recommendation keeps the original's prompt and URL, so its citations carry over and the recommendation closes.

### Article statuses

- **Brief:** created but not written yet.
- **Draft:** written. Generating again sets the article back to Draft.
- **Ready:** you selected **Mark ready**.
- **Published:** you added the live URL.
- **Tracked:** set automatically once a tracked AI answer cites the URL, or once the article targets a prompt and Google has indexed it.

Citations count each time the published URL appears as a source in your project's tracked AI answers.

## Credits and limits

On hosted OpenSEO, writing and optimizing articles, and suggesting a prompt for your own title, are billed as used under **Content Generation**. You need enough credits to start a generation.

Each generation, including a regeneration, also uses one article from your monthly allowance: 5 on Free and Base, 25 on Pro and 100 on Agency. The allowance is shared across your organization and resets on the 1st of each month (UTC). One article can draw on 60,000 characters of knowledge on Free and Base, 120,000 on Pro and 200,000 on Agency. See [Plans, credits and billing](/docs/billing).

Self-hosted OpenSEO has no allowance or knowledge limit. Usage is billed by OpenRouter to your own key.

## Use it from an AI assistant

The [MCP server](/docs/mcp) has these content tools:

- `get_content_recommendations` lists the open recommendations.
- `list_content_items` lists the project's articles with their status, generation status and publication URL.
- `generate_article` writes an article for a tracked prompt or a title, optionally from chosen knowledge documents and a style. It returns the estimated credits (empty when self-hosted), runs in the background and uses credits and allowance like the app. If a check refuses the request, nothing is created.
- `get_content_item` returns an article's status, why its last generation failed if it did, its citation count and the latest Markdown.

- `update_content_item` saves an edited version, or changes an article's status, for example to published with its publication URL.
- `request_content_indexing` sends published items to IndexNow and Search Console inspection. It is free.
- `optimize_content` creates an optimize draft from a page URL or pasted text and generates it. It uses credits and one article from your monthly allowance, like `generate_article`.
- `accept_proposed_prompt` adds an article's proposed prompt to AI visibility tracking, creating a tracker if you have none.
