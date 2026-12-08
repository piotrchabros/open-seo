---
title: "OpenSEO MCP tools"
description: "Everything your agent can do through OpenSEO MCP, and which tools use credits."
---

OpenSEO MCP exposes tools for SEO research workflows:

- Research keywords with volume, difficulty, and CPC.
- Fetch live Google organic SERP results for keywords.
- Find exact keyword, page, rank, volume, CPC, intent, and traffic rows for a domain or page.
- Compare SERP competitors across a supplied keyword set.
- Search local businesses near a coordinate, filtering by rating, review count, or claimed status.
- Fetch one Maps or Local Finder SERP, and read Google Business Q&A when needed.
- Audit a Google Business Profile: categories, rating, hours, photos, and claim status.
- Collect Google reviews (including reviews from other sites) and Google Business posts.
- Look up valid Google Business category slugs.
- Check Google Maps rank at each point of a grid around a business.
- Hydrate keywords with search volume, difficulty, intent, CPC, and trends.
- List saved keywords from an OpenSEO project.
- Save useful keywords back to OpenSEO.
- Create and run rank trackers, add or remove keywords, and read the latest positions and rank history. Estimating a check's cost is free; running one uses credits.
- Summarize a domain's organic footprint.
- Find keywords a domain already ranks for.
- Check backlink and referring-domain overview data.
- Explore a prompt in ChatGPT or compare answers and available citations across selected AI models. ChatGPT is the default; uncached answers use credits.
- Research questions about a keyword with ChatGPT's answers and cited sources (uses credits).
- Add and remove the keywords listed on Prompt Research (free, no credits).
- Configure AI prompt tracking, preview cost, and start or pause scheduled checks.
- Read and export saved AI answers, trends, citations, and competitor appearances without using credits.
- List the Search Console sites and Google Analytics properties your connected Google accounts can see, and bind one to a project (free, no credits). Connecting a Google account itself still happens in Settings > Integrations.
- Read first-party Google Search Console performance (clicks, impressions, CTR, position).
- Inspect index status, crawl, and canonical for specific URLs (up to 10 per call).
- Tell Bing and other IndexNow search engines which pages on your site were added, changed, or removed (free, no credits). Your site hosts the project's key file, shown in Settings > Integrations. Google doesn't use IndexNow.
- Read and update a project's shared context: business, goal, positioning, writing preferences, competitors, key pages, and a research log (free, no credits).
- Save and read HTML reports on a project (free, no credits). New reports are private. On hosted OpenSEO, explicitly ask the agent to publish with `set_report_sharing` (`public: true`) or revoke the link (`public: false`). `get_report` returns `report.shareUrl` for an existing public link, or `null` when unavailable.
- List a project's report templates, and save a reusable report brief to the project (free, no credits).
- Run an [AI readiness audit](/docs/ai-readiness) on a site and read its results. Runs count against your monthly audit allowance; reading results uses no credits.
- Check a page or whole site for [schema markup](/docs/schema-markup), read recommendations, and generate JSON-LD. Whole-site checks count against your monthly allowance; reads use no credits. Mark a recommendation deployed (starts a free page re-check) or dismiss it.
- Read [prompt intelligence](/docs/prompt-intelligence) ratings for tracked prompts and override a prompt's classification (free, no credits).
- Rate unrated prompts now (uses credits).
- Archive, restore, or delete prompts. Only archived prompts can be deleted, and deleting is permanent.
- Run a [brand analysis](/docs/brand-analysis) (uses credits and counts against your monthly allowance) and read a saved one (free, no credits).
- List [knowledge base](/docs/knowledge-base) documents and add text or URL documents. Listing is free; automatic tagging of added documents uses credits.
- Create, rename, move (between the shared and project base), trash and restore knowledge catalogs. File upload stays in the app.
- List the [growth actions](/docs/actions) OpenSEO suggests for a project, filtered by type, status, theme or search text (`list_actions`), and read one in full with its reason, steps and history (`get_action`). Free, no credits.
- Add your own growth action (`create_action`), and change the status, text, rating, due date or assignee of one or more actions, or add targets to one that has none (`update_action`). Free, no credits. On an outreach action you can also save the draft message; OpenSEO never sends it. Marking schema work done records it as deployed and awaiting a re-check, and starts no check.
- Read a project's [SEO monitoring](/docs/monitoring) status: the health score with its areas, each area's key numbers and freshness, open incidents and next steps (`get_monitoring_summary`). List incidents for one project or the whole organization (`list_monitoring_incidents`), read one with its values, evidence and history (`get_monitoring_incident`), and list detected backlink changes (`get_backlink_changes`). Free, no credits.
- Acknowledge, start, assign, mute or close a monitoring incident (`update_monitoring_incident`), or turn it into a growth action (`create_action_from_incident`). Free, no credits. Agents can't turn monitoring on or change monitors, pages, thresholds or limits; that stays in the app.
- Run the next step of a growth action (`run_action_step`): submit its pages for indexing, or re-check whether a technical or schema problem is fixed. Submitting and schema re-checks show the effect first and only run when you pass `confirm: true`. It's free, except that on hosted OpenSEO a schema re-check may use credits when a page needs JavaScript rendering.
- Read what changed in AI visibility, AI citation rate, Search Console clicks, impressions and position, and tracked rank 2, 4 and 8 weeks after an action was done (`get_action_impact`, free, no credits). The change doesn't prove that the action caused it.
- Run a [growth analysis](/docs/actions#analysis) of the project's data (`run_growth_analysis`, free, no credits). Without `maxCostUsd` it returns the estimate and the missing sources and starts nothing. To start, the agent passes a `maxCostUsd` that covers the estimate, which is currently 0. The analysis runs in the background and proposes up to 10 actions. Only one runs per project at a time, and an interrupted one can be resumed with `resumeAnalysisId`.
- Read an analysis (`get_growth_analysis`, free, no credits): its status, summary, top steps, ranked actions, data used and missing, and past analyses, 20 at a time by default. Read it again to see when a run is done.
- List [content studio](/docs/content-studio) recommendations and articles, and read an article's status, citation count and latest Markdown (free, no credits).
- Write an article for a tracked prompt or a title, optionally from chosen knowledge documents and a style. It uses credits and, on hosted OpenSEO, one article from your monthly allowance. Writing runs in the background, so read the article again to see when it's done.
- Check an article against OpenSEO's SEO and readability rules, by item or as pasted Markdown with a keyphrase (`check_article`, free, saves nothing). Each rule comes back green, orange or red with a hint.
- Edit an article's version, status (for example published, with its URL) or SEO fields: focus keyphrase, synonyms, SEO title, meta description and slug (`update_content_item`). Request indexing for published items through IndexNow and Search Console inspection (free, no credits).
- Optimize an existing page or pasted text into a draft. It uses credits and one article from your monthly allowance, like writing one.
- Add an article's proposed prompt to AI visibility tracking. If the project has no tracker, this creates one with weekly paid checks.
- Build [content topics](/docs/content-studio#topics) from your Search Console queries, keywords and competitors (`build_content_topics`). Without `maxCostUsd` it only returns the estimate; the build uses credits for keyword data and topic grouping, and runs in the background.
- Read topics with their recommendation, score, volume and difficulty (`get_content_topics`, free, no credits). Pin, reject, rename, merge or split topics and move keywords between them (`update_content_topic`, free, no credits).
- Suggest up to 3 article titles for a topic from its most searched keywords (`suggest_article_titles`, free, buys no keyword data). Polishing them with a language model uses credits: without `confirm: true` it only returns the cost. Pass a title with its keyword and the `topicId` to `generate_article` to write it, linked to the topic.
- Accept topics into the [content plan](/docs/content-studio#plan), set due dates and authors, and change articles per month (`update_content_topic`). Read the plan by due date with status and linked article (`get_content_plan`). Free, no credits.
- Turn a [brand analysis](/docs/brand-analysis) gap topic into a content recommendation (free, no credits).
- Read [AI traffic](/docs/ai-traffic) from AI crawlers and referrals (free, no credits).
- Read [AI ads](/docs/ai-ads) data (free, no credits).
- Read period metrics for [AI visibility](/docs/ai-visibility) (free, no credits).
- Load Visits and DR for the source domains cited in your AI answers (paid). It returns the estimate first and only runs when you pass `maxCostUsd`.
- Tracker settings also include tracking ads and assessing brand mentions.

The [AI Agent](/docs/actions#ai-agent) chat inside OpenSEO has many of these tools, but not all. It asks for your approval before it changes actions or starts larger jobs.

To connect an agent, see [Set up OpenSEO MCP](/docs/mcp).
