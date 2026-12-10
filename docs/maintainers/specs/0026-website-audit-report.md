# Website audit report

A prospect or client audit used to be a dozen separate tool calls: crawl, speed tests, domain overview, backlinks, ranked keywords, competitors, keyword ideas, AI readiness, AI answers. The agent had to remember the order, decide how much to spend and then write the result up. This feature turns that into one request that is priced up front, one stored audit to read back, and a saved report a person can send.

## What a person gets

- One MCP tool, `start_website_audit`, runs the whole data collection for a domain. Without a spending cap it only returns an estimate and spends nothing. With a cap (`maxCostUsd`) the call is the approval and the work starts.
- One free MCP tool, `get_website_audit`, reads the stored audit back in four parts: `summary`, `details`, `visibility` and `pages`.
- The `prospect-audit` skill turns the four parts into a Polish report with a fixed structure and saves it with `save_report`.
- The AI Agent (SAM) can save, list and read reports, so the same report can be written from inside the app.
- A report can be downloaded as Markdown.

## What the audit collects

Every source is fixed and bounded, so the price is known before anything runs.

- **Crawl with Lighthouse.** The site audit's issues, plus Lighthouse on a sample of pages, mobile and desktop. The crawl reads the start page before it queues anything else, so the site's navigation leads the queue rather than sitemap order, and it skips WordPress attachment sitemaps and `?attachment_id=` links: those pages redirect to media files, and on a shop they used up most of a 100-page budget before any product page was reached. Elementor and ElementsKit header, footer and popup templates are skipped too: SEO plugins list them in the sitemap, but they are page fragments, and counting them as pages added orphaned pages and thin content that no visitor sees.
- **AI readiness** on at most 10 URLs.
- **Organic visibility.** Estimated traffic and keyword count, how many keywords rank in the top 3, 10 and 50, backlinks, ranked keywords, search competitors with the same rank counts for the first five, keyword ideas from at most 3 seed keywords, and the keywords for which Google's AI Overview cites the site. Marketplaces, directories, social and video sites rank for almost every product search without competing as a business, so they are dropped from the search competitors; keyword ideas that share fewer than two words with their seed are dropped too, because the research also returns ideas that only share a generic word such as "machine".
- **Backlink profile.** The backlinks overview the app already shows (counts, spam score, broken backlinks, a year of history), the 10 strongest referring domains, the link texts of the strongest link from each of up to 100 linking domains, and the backlink counts of the first three search competitors.
- **AI visibility.** Up to 10 buyer prompts written for the site and asked once in ChatGPT, Google AI Overviews and Google AI Mode, followed by a brand analysis.
- **Security.** Passive checks of HTTPS, the certificate and, on WordPress sites, the public version and plugin information.

A step that fails or has no data for a small site is recorded as an error for that section instead of failing the audit, so the report can say what it could not check.

## Estimate, then one approval

The estimate lists each source with its cost, and the total is what the cap is compared with. A cap below the estimate is refused. Passing a cap is the only approval, so an agent can never start paid work by accident, and the AI Agent shows its usual approval card with the same breakdown. In the AI Agent the card is the approval: the agent calls the paid tool right after the estimate and nothing starts until the person presses Approve.

Model calls (writing and rating the prompts, judging answers, the brand analysis) cost what they use, so they are listed with an estimate and marked as billed as used. They are not part of the cap, because a cap can only be compared with a price that is known in advance.

One approval for the whole bundle was chosen over asking before each source. A person who wants an audit wants all of it, and ten prompts in a row would make agents skip the audit and call single tools instead. Running the sources one by one under a shared budget was rejected because the total could not be shown before the work began.

## Every audit is stored

Each start creates a website audit record with its own id. The record links the crawl, the readiness check, the AI visibility run, the brand analysis and the saved report, and holds what the start looked up: organic visibility, keywords, competitors, security results and the sections that failed. The lists live in their own tables with typed columns, like the growth and brand analysis records, not in a JSON document.

The first version returned the organic data only in the start result. An agent that lost that result, or a person who came back the next day, could not rebuild the report without paying again. Storing the audit also lets a second agent, for example one that fixes the site, read the findings by id.

- `get_website_audit` takes a `websiteAuditId`. With no id it reads the project's latest audit.
- `list_site_audits` shows the `websiteAuditId` next to each crawl that was part of a website audit. A separate listing tool was rejected: the crawl list already is the list of audits.
- `save_report` accepts a `websiteAuditId` and links the report to the audit. The id is checked against the project before anything is saved.

## Reading the audit in six parts

`get_website_audit` is free, never starts paid work, and can be called repeatedly while the audit finishes. A part that is still being collected returns a running state with its progress.

- **summary**: crawl totals, the top issues with how to fix them, Lighthouse and Core Web Vitals medians, AI readiness, structured data coverage, the checked content sample, content-rating and content-structure counts, security, and the failed sections.
- **details**: the long lists, described below.
- **visibility**: the stored organic data, the AI answers, Prompt Intelligence and Brand Analysis.
- **architecture**: internal linking and cannibalization, described below.
- **findings**: the ranked finding rows for the report summary, computed on the server from the other parts, with the count per severity, a ready summary line and the worst severity per area. Described below.
- **pages**: every indexable page's content structure, with the problems found, a hundred pages per read with an offset for the next. It is its own part because one list for every page cannot share a part with the other details under the AI Agent's tool-output limit, and a list cut to fit would hide pages without saying so.

One read with everything was rejected because it is larger than the AI Agent can take from a single tool result. A separate tool per part was rejected because the parts are views of one record, and one tool with a `part` input keeps the audit a two-tool feature.

Every part is capped in size. Lists are cut to their highest-value rows, such as keywords ranked by traffic, and counts are given for the whole set so the report does not present a sample as the full site.

The summary picks up to 15 pages, services and articles, and runs the article SEO checker (see spec 0025) on their text. Utility pages (contact, legal, account, tag and search pages), section listings and very short pages are left out. Pages are ranked by their organic traffic in the audit's own keyword data, then by crawl depth and length, so the pages that matter most to the business are checked first. Each page is checked against one focus keyphrase: the page's top ranking keyword when the audit's keyword data has one, otherwise a short phrase taken from its H1 or title, which the report marks as an assumption.

- A keyphrase written by a model was rejected: two reads of the same audit could disagree.
- Ranking pages by inbound internal links was rejected: the link graph is not kept after the crawl.
- Checking every page was rejected: the summary would grow without bound and every read would fetch the whole site again.
- Extra keyword lookups per page were rejected: a free read must not spend.

### Details an agent can fix from

Each finding in the details carries the page, the element or file where known, the measured value and a short fix hint. Thresholds are given once instead of on every row. Crawl issues come with up to three example pages per type; the full list for a type is the site audit's own issue read.

- **Core Web Vitals per page.** Score, FCP, LCP, TBT, CLS and Speed Index for each tested URL on mobile and desktop, with the metrics over the threshold named. These are read from the Lighthouse results the crawl already stored, so no test is run twice.
- **Real-user data.** Lab results are joined with field data from the Chrome UX Report for the origin and each tested URL. This needs an optional API key. Without it the details say that field data is not configured, and the report writes "not checked" instead of implying a pass. A page with too little traffic returns "no data", which is a different answer from "not configured". PageSpeed Insights without a key was rejected: it re-runs Lighthouse on every call, which is slow, and it shares a quota with every other caller on the same network.
- **Images.** Files that could be smaller, with their page, size and possible saving, from the Lighthouse sample. The image checks overlap (compression, modern formats, sizing), so an image is listed once with its largest saving and the total is the sum of those, not the sum of every check.
- **Content rating for every page.** Each indexable page is rated good, average or poor from three signals: word count, headings phrased as questions, and links to other pages from the body text (links in the menu, header, footer and sidebar don't count). The signals are computed while the crawler parses the page. Fetching every page again at read time was rejected for cost, keeping all heading text for storage, and a model-written rating because the same page could get two different ratings.
- **Content structure for every page.** H1 count, H2 and H3 counts, headings phrased as questions, an FAQ section (an FAQ heading in the body text, or question blocks such as expandable questions) and FAQPage markup, also computed while parsing. Only the text of the first H1 is kept, for the report and the keyphrase fallback. Skipped heading levels come from the crawl's own heading-order issue rather than a second copy. An audit made before these signals existed reads them as not checked, never as zero.
- **Accessibility.** Contrast errors with the measured and required ratio, and links and buttons without an accessible name, from the Lighthouse sample. Images without alt text are counted across the whole crawl, with image addresses for the first pages. When Lighthouse did not run, the number of pages checked is zero, which the report must read as "not checked", not as "no errors".

### Lighthouse runs that fail

A Lighthouse run that fails with a transient page error (the page answered with an error, hung, or never painted) is retried once after a short wait. Failed runs cost nothing, so the retry does not add spend. A run that still fails is listed in the details with its page, device and reason, and a page that failed because the server answered with an error becomes a high finding: a site that intermittently returns server errors is a real problem a visitor would hit, not a gap in the audit.

### Pictures

The details carry pictures where they show a finding better than words: a crop of the element with too little contrast, and a small thumbnail of each heavy image and of images without alt text. The crop is cut from the full-page screenshot Lighthouse already returns, which is kept only when the page has contrast errors. Pictures are made with Cloudflare Images, outside the worker's memory, stored next to the audit and named from a hash of their source, so two reads give the same names. Each item in the details names its picture, or none.

- Pictures are optional. A deployment without the Images binding, or a source that cannot be fetched safely, gives items without pictures and the report reads the same without them.
- Taking new screenshots with a browser was rejected: Lighthouse already took one, and a second browser run would add cost and time.
- Linking to the original image on the client's site was rejected: the report would break when the site changes, and the CRM would have to fetch from a third party.

### Backlink profile

The link texts come from a sample: the strongest link of each linking domain, up to 100 domains. A full anchor breakdown is a separate paid endpoint with its own row pricing, and for a sales report the strongest links show the mix well enough; the report says it is a sample. Competitors are compared on referring domains, the count search engines weigh most, for the first three only, so the comparison stays a fixed price. The findings flag a site with under half the competitors' average referring domains, a year that lost more referring domains than it gained, a high spam score and links to pages that no longer exist. The thresholds are fixed so two reads give the same rows.

### Internal linking

When a crawl finishes, the link graph it kept for broken-link and orphan checks also gives each page the number of other crawled pages that link to it, stored with the page. It is counted when the crawl stopped at its page limit too, since it counts links between the pages read; it is left empty only when the crawl's storage budget cut the link graph short. Older audits have no count and the report says "not checked".

The architecture part lists pages by clicks from the start page, pages with Google traffic in the audit's keyword data that have at most two links from other pages, the other weakly linked pages, and the most linked pages. Pages nothing links to are already the crawl's orphan pages and are not listed again. Keeping the whole link graph after the crawl was rejected: it is large, and the report needs only a count per page.

### Cannibalization

Pages are grouped as competing for one phrase on three signals, in this order: two or more pages rank for the phrase or a close variant of it in the audit's ranked keywords; a page ranks for a phrase and another page's H1 or the first part of its title is exactly that phrase; or pages share the same H1. Phrases are compared as sets of word stems, so Polish inflections and word order match. Pagination pages, pages canonicalized to another URL and one-word phrases are left out, and the same pages found by two signals count once. A product page that adds a model name to the phrase does not count, so a shop's catalogue is not reported as competing with its category page.

- Google Search Console data was rejected: it is the best source, but a prospect has not given access.
- Comparing page text was rejected: it needs every page fetched again, and the duplicate-content check already covers identical text.
- The groups are signals, not proof, and the report says so.

### Links to redirecting pages

The site audit reports an internal link whose target redirects as its own low-severity issue, next to broken links. It applies to every site audit, not only website audits.

## Security checks

The checks are passive: each request is one a browser could make, and nothing is sent to the site beyond page reads.

- The home page is read over HTTPS, and plain HTTP is checked for a redirect to HTTPS.
- On a WordPress site the audit reads the version the site shows, the plugins referenced by the home page and up to five of the pages chosen for the AI readiness check (many plugins load only on the pages that use them), their public readme files, whether the XML-RPC endpoint answers, and whether a debug log is publicly readable. Versions are compared with the public WordPress.org directory, which also says when a plugin was closed. A plugin that is not in the directory is reported as such; it is usually a premium plugin, not a removed one.
- The certificate's expiry date comes from public Certificate Transparency logs.

What the audit never does: send a POST to the site, try to log in, guess paths beyond the fixed list, or keep the contents of a file it found. A debug log is only recognized, not stored or returned. Every request to the audited site goes through the same address screening as the crawler, including each redirect hop.

The XML-RPC check uses a plain GET. Asking the endpoint for its method list would be more precise, but it is an active request to someone else's server, and the audit is often run on a site whose owner has not agreed to anything yet.

The served certificate cannot be read from the runtime the app runs on, which is why the expiry date comes from the transparency logs. The report says so, because a server may still present an older certificate. A second public log search service was rejected as too slow and unreliable for large domains.

The report describes what public URLs show. It does not call a site hacked or vulnerable.

## AI visibility by default

The audit writes prompts for the site (one topic per seed keyword, at most two topics of five prompts), saves them as an AI visibility tracker, and runs one check. It uses the tracker machinery, not a one-shot check that stores nothing, for two reasons. Brand Analysis reads only stored answers from finished runs, and Prompt Intelligence reads tracked prompts, so a check that stored nothing could feed neither. And the results appear in the app's Prompt Tracking, Prompt Intelligence and Brand Analysis pages with no extra work.

- **The tracker is saved paused.** A normal tracker starts with a weekly schedule. An audit is a one-time look at a prospect, so the tracker is created with no schedule in the same write, with no moment in which a weekly check exists. Turning monitoring on later is the person's decision. The audit's check is recorded as the tracker's baseline, so turning the schedule on does not buy a second one.
- **Engines.** ChatGPT, Google AI Overviews and Google AI Mode, minus any that cannot collect in the project's country. The dropped engines are named in the estimate, and the tracker never falls back to another market.
- **Competitors.** Answers are matched against the project's competitors. If the project has none, the audit saves the competitor domains it was given, or else the top search competitors, to the project context first.
- **A project that already tracks AI visibility.** The audit checks the tracker's own active prompts once more, priced in the estimate, and a brand analysis follows as usual. The tracker's prompts, engines and schedule are not changed. If a check of that tracker is already collecting answers, the audit uses it instead of starting a second one. Reading the tracker's latest finished check instead was rejected: a tracker whose check never finished, or was only just saved, left the report with an empty AI section, and an old check gave a client report stale answers. Audits made before this change still read the latest finished check.
- **When it is skipped.** The part is left out, with the reason in the estimate, when the project's website is not the audited site (answers are matched against the project's brand), when the project's tracker has no active prompts, or when the server has no AI model or search data key. The rest of the audit still runs.

### Brand lookup removed

The first version offered an opt-in brand lookup in a database of past AI answers. It was the most expensive optional part, needed a paid plan, covered two platforms and stored nothing. The prompt check replaces it in the audit: it asks questions written for this business and keeps the answers. Brand lookup remains its own feature in the app.

### Brand analysis follows the check

When the AI check finishes, the audit starts a brand analysis over that run's answers. It is part of the same approval, so the person is not asked twice. The step looks up the website audit by its run, so ordinary tracker runs are unaffected, and a failure (no allowance left, no credits, no answers) is recorded on the audit and never fails the check.

Two other triggers were rejected. Starting the analysis from `get_website_audit` would make a free read spend. Having the skill call the brand analysis tool would show a second approval card in the AI Agent and need a second yes over MCP.

### Sections appear only when they show something

Prompt Intelligence is included when at least one prompt has been rated. Brand Analysis is included when its run finished with gap topics or conflicting statements. Otherwise the part returns nothing for that section plus a one-line note saying why, and the report leaves the subsection out without renumbering the others.

## The report

The `prospect-audit` skill writes the report in Polish from the three parts. Every number is copied from a tool result; "not checked" and "no data" are written as such, never as zero.

- The summary opens with a table of findings ranked critical, high, medium and low with the number of occurrences. The rows, their severity and their counts come from the findings part, so the chart, the summary line and the table cannot disagree. The scorecard takes each area's status from the same part. Leaving the ranking to the skill was rejected: the first reports gave the same metric two different severities and counted one problem twice.
- Pictures are referenced from the Markdown as `images/<name>`. When the report is saved, a referenced picture that does not belong to the audit is refused, and the pictures are embedded in the rendered page.
- Saving a website audit report is refused when the summary line, the findings table and the front matter counts disagree, when a placeholder is left in, or when a table shows a raw internal value instead of a word. The error names what to fix.
- A 30, 60 or 90 day stage with no items is left out rather than written empty.
- A user experience and AI-friendliness section is an expert assessment from the pages the agent read before spending anything. It is labelled as qualitative.
- Weekly AI monitoring is proposed as a workstream in the scope of work. The audit does not turn it on.
- The front matter is machine-readable and carries the website audit id, so an agent reading the Markdown later can find the stored audit.

### Actions are offered, not created

Findings do not become Actions on their own. A prospect is not yet a client, and Actions measure the effect of work on a site the agency is working on. After saving the report the skill offers to add the top priorities to Actions and does so only on a yes. Once the prospect's project is worked on, growth analysis already derives Actions from the stored crawl.

## Markdown reports

Reports store either HTML or Markdown, not both. Markdown fits the AI Agent, which writes Markdown more reliably than a full HTML page, and it is easy to paste into a document or an email.

- A Markdown report is shown in the app as a rendered page, and shared links render it the same way.
- `/r/<id>.md` and the **Download Markdown** button return the source.
- MCP `get_report` returns the Markdown source when `includeMarkdown` is set. The default stays metadata only so listing and reading a report does not fill the agent's context.

Converting Markdown to HTML on save was rejected: the stored text would no longer be what the author wrote, and edits would round-trip badly.

## The AI Agent and reports

The AI Agent gets `save_report`, `list_reports` and `get_report`. Saving and reading are free, so they need no approval card. The AI Agent saves Markdown only, because its chat interface can't preview a full HTML page before saving. It reads and lists both kinds.

Keeping the AI Agent out of reports, as the first version did, left the in-app chat unable to finish the job it had just done: the audit ended with a chat answer that a person had to copy out.
