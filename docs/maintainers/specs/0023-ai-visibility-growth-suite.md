# AI visibility growth suite

AI visibility started as a way to measure what AI assistants say about a brand. The growth suite extends it from measuring answers to acting on them: judging how answers describe the brand, checking whether pages are easy for AI to read and cite, fixing the structured data that is missing, deciding which prompts matter, explaining where competitors win, feeding the company's own material into that work, turning gaps into articles and following them until AI answers cite them, and watching which bots visit the site and who advertises in AI answers.

Each capability is a page in the app with a matching set of agent tools. The sections below cover the foundations they share, then each capability in turn.

## Shared foundations

### Background jobs

Readiness audits, whole-site schema checks, prompt rating, brand analysis, knowledge ingestion and article generation all run longer than a request should. They share one background job runner whose payload says which kind of job to run. Each feature keeps its own status record, so there is no generic job table to keep consistent. Steps that spend money run once and are never retried, so a transient failure cannot bill twice. Steps that only fetch and parse retry normally. Mention assessment is the exception: it belongs to the same run as the answers it judges, so it is a final step of the existing AI visibility run rather than a separate job.

Running the work inside the request was considered, and a whole-site check or a brand analysis would exceed request time. Adding these jobs to the AI visibility runner would blur that runner's purpose and its retry rules. A generic queue would add infrastructure the product does not otherwise use.

### One metered language model path

Every language model call goes through a single path that requires an OpenRouter key (or the gateway's model proxy on Every App), checks that the customer can pay before starting, asks for structured output validated against a schema, and bills the cost of each step as it finishes. Hosted installs fail closed without credits. Self-hosted installs without a key see a prompt to add one, and features that can still work without a model, such as manual overrides, keep working.

Workers AI was considered and rejected because it is not part of the shipped bundle. Calling provider SDKs directly would bypass key gating and cost accounting. The single path works the same in hosted, self-hosted and Every App modes.

### Monthly allowances

Readiness URLs, whole-site schema pages, brand analyses and articles are limited per plan per month on hosted installs. Self-hosted and Every App installs are unlimited and record nothing. The period is the UTC calendar month.

An allowance is claimed before the work starts. Each unit is a row with a number from one up to the plan limit, and a uniqueness guard on the organization, allowance, period and number means two concurrent requests can never take the same unit. If an insert hits the guard, either the allowance is used up or another request won the slot, and the request is refused. Units that end in "could not be checked", and brand analyses that fail, give their unit back by deleting the claim. A completed analysis keeps it. Article generations that fail, or whose job dies, give their unit back the same way, and each generation, a regeneration included, is its own unit.

Knowledge storage is a stock limit rather than a monthly flow. The organization has a running character total, and a document is admitted by a conditional update to that total in the same write that stores the document, so concurrent uploads cannot pass the limit. Moving a document to the trash lowers the total and restoring it must fit again.

Autumn metered features were considered. They need billing-dashboard configuration per allowance and do not exist when self-hosting. Counting usage and then acting is unsafe under concurrency. Credits alone would not give people a visible limit on what they can run.

### Hosted-only limits

Limits exist to protect hosted capacity and credits. No growth feature requires a paid plan, and nothing is gated on being self-hosted. When an allowance runs out the app says the plan limit is reached and when it resets.

## AI visibility metrics and mention assessment

Prompt Tracking gains period metrics and a judgement of how each answer describes the brand.

After each run, a low-cost model pass rates every tracked brand that an answer mentions or cites. Each rating has a sentiment (positive, neutral or negative) and a citation quality (primary, supporting, passing or none). Several answers are rated per call. Ratings are stored next to the mention rather than on it: the mention is a collection fact that the matcher can re-create, while the rating is a model's opinion. A failed or skipped rating leaves no record and the app shows "not assessed". Assessment is a per-tracker setting, on by default, and does not backfill answers collected while it was off. A late pass picks up answers that arrive after the run finished.

Period metrics are computed on read from stored answers over a date window, and can be sliced by engine, topic and prompt:

- Visibility is the share of answers that mention the brand.
- Citation rate is the share of answers that cite the brand's site.
- Average position is the rank of the brand among tracked brands by first mention. It is not a rank among every brand named in the answer, because the matcher does not extract brands nobody tracks.
- The sentiment split counts positive, neutral, negative and not assessed answers.
- The reach index blends visibility across engines with a dated table of engine weights, divided by the weights of the engines that answered.
- Biggest movers compare each prompt with the previous period of equal length and need at least seven days in each.

Only finished runs count. Branded prompts and failed collections are excluded, and the page says how many failures were left out. The Answers view can be filtered by brand and sentiment, and the Citations view shows visits and domain rank for cited domains when asked.

The research proposed weights based on each engine's share of usage. The merged table weights all engines equally, because public usage figures are not comparable across them, and the page says so next to the weights. Ranking against every brand in an answer, keyword sentiment lexicons (weak outside English) and live market-share data (no reliable free source) were considered and lost.

## AI readiness audits

A readiness audit takes a short list of page URLs and reports whether each page is easy for AI assistants to find, read and cite. It runs eight deterministic checks:

- Four structured data checks: HowTo, Organization, BreadcrumbList and FAQ. A check applies only when the page signals call for it, for example FAQ needs at least two question headings and Organization applies to the home and about pages.
- Structure: one top-level heading, no skipped heading levels, at least one list or table, and a short opening paragraph.
- AI crawler access: the page is indexable and the site's robots rules allow the main AI crawlers.
- Authority: most of author, date, outbound links to other sites, and an about or contact link.
- Reading age, for English and Polish.

The share of headings phrased as questions is reported for information and does not affect the score. A page's score is passed checks over applicable checks, and every failure maps to a fixed piece of fix text. Fixes for structured data link to the schema page, where the markup can be generated.

Pages are fetched with the same safeguards as site audits, including refusal of private hosts and caps on redirects, size and time. Only JSON-LD is read. Pages that are an empty shell built by JavaScript are rendered once so they can be checked. If rendering is unavailable, fails or credits are short, the page is reported as "could not be checked" and its allowance unit is returned. Pages that cannot be fetched are reported the same way, with a plain reason.

An LLM judge was considered and rejected: it costs money, gives different answers on different runs and is hard to explain to the person reading the result. A second HTML parser was rejected in favour of the site audit's analyzer, which already carries the safety guarantees. Microdata and RDFa were left out because generators emit JSON-LD.

Reading age for Polish uses a Gunning FOG based measure instead of the Pisarek variant the research proposed. A page that returns an error status is reported as unreachable rather than as a failed crawl check.

## Schema loop

The schema page walks through four stages: check, generate, deploy, re-check.

A check reads the JSON-LD on one page, or on a sample of a site's pages. For a whole-site check the pages come from the latest completed site audit when it is recent, and from the sitemap otherwise. Each typed node is validated against a hand-kept table of required and recommended properties per type. A page is fine when only recommended properties are missing. The check raises prioritised recommendations: Organization and WebSite for the whole site, BreadcrumbList for each page that lacks one, and fixes for critical problems in existing markup.

Generation fills fixed templates from the page and a company profile (legal name, address, logo, contact details, profile links). It covers five types: Organization (LocalBusiness when an address is present), WebSite, BreadcrumbList, FAQPage and Article. The person pastes the code into their own site and marks it deployed. That starts a free re-check, which resolves the recommendation or returns it to the deploy stage. A page re-check also reads the home page, so markup deployed once site-wide resolves its recommendation. A dismissed recommendation stays dismissed while the problem persists. A check that finds the markup in place resolves it, and a later failure raises a new one.

Single-page checks, re-checks and generation are free. Whole-site checks draw on a monthly allowance per page, and unreachable pages are returned. Like readiness audits, schema checks render a page built entirely by script once, holding rendering credits on hosted installs. If rendering is unavailable, fails or credits are short, the page is reported as unreachable and its allowance unit is returned.

LLM-written markup was considered and rejected because it invents properties and costs credits, while templates are stable and free. The full schema.org vocabulary is more than the handful of types worth recommending. The research planned eight to ten generated types and shipped five. A CMS integration for deployment was left out because it would need a connector per platform.

The company profile is shared with the knowledge base.

## Prompt intelligence

Prompt intelligence rates every tracked prompt on four things: priority (one to five), funnel stage (awareness, consideration, comparison or decision), health (healthy, average or weak, with the factor that limits it, such as too generic, names the brand, low buying intent, ambiguous or off profile) and fit to the business. The page joins these ratings with visibility metrics for the chosen window. It shows a topic by funnel stage matrix that marks the least covered stage, and a prompt table with filters, archive and export.

A background job sends prompts in batches, with the project's business context, to a model and asks for structured ratings. Competitors are not sent. Rating runs after prompts are created by saving a tracker, setting up the website or finishing AI research setup, and on request. It never runs on page load or on a schedule. If credits run out it stops and the remaining prompts stay "awaiting rating".

People can override priority and funnel stage. Overrides are stored apart from the AI rating and read in preference to it, so re-rating or editing a prompt never overwrites them, and overrides work without a model key. Health and fit have no override because they describe the prompt, not a decision.

Keeping the user's value in the same record as the AI value with a source flag was considered, and a separate record won because the job can replace AI ratings without checking what a person touched. Rating on a schedule would spend credits on prompts nobody changed.

The AI Ads page links to this one with a prompt filter to show prompts that have no ads.

## Brand analysis

Brand analysis explains where competitors are recommended instead of the brand. It works on already-collected answers for a date window, using non-branded prompts and the tracked competitors, and collects nothing new.

For each topic it finds the tracked brand with the highest mention share. That brand is the leader, and the gap is the leader's share minus the brand's. Gaps are graded critical, moderate or low. The largest gaps then get a model-written explanation of why the leader wins and why the brand is missing, grounded in sample answers, the project context, the company profile and excerpts from the knowledge base (the topic's catalog first, then the shared base, within a size cap). Each explanation links to the answers it came from. A final pass looks at answers that mention the brand and lists statements that conflict with the project's own facts. Sentiment is taken from mention assessment rather than computed again.

Runs are started by hand, one at a time per project, and each is saved so the page can chart sentiment and gap severity over time. A failed run returns its allowance. If credits run out part way, the remaining topics are left unexplained, the audit is skipped and the run still completes with what it has. A run whose job has died is taken over when someone starts the next run, so a crashed run never blocks the project.

A schedule was left out because each run costs real credits and the inputs only change when tracking runs. Turning a gap into a content recommendation belongs with the content studio.

## Knowledge base

The knowledge base holds the company's own material for AI-assisted work to draw on. Material is organised in catalogs, which can be nested. A catalog belongs to the organization and either to one project or to the shared base visible from every project. Each catalog tracks coverage of five kinds of material: hard numbers, case studies, service scope and audience, source URLs and differentiators. A company profile tab holds the overview, positioning and the profile shared with the schema page.

Documents arrive as PDF, Word, text, Markdown or HTML files, as pasted text or as a URL. Text is extracted on arrival and only the text is stored, up to a cap per document. Original files are not kept. Scanned documents without text are refused because there is no OCR. One model call per document tags which kinds of material it covers. Without a key, or when credits are short, the document is stored but left untagged or marked failed. URL documents keep paragraph breaks, as uploaded HTML does.

The organization has a total character limit, enforced as described under allowances. Deleting moves catalogs and documents to a trash that is purged after 30 days. A catalog restores with its contents, and a document inside a trashed catalog needs its catalog restored first.

Brand analysis reads it when explaining gaps, and the content studio when writing articles. Keeping originals in object storage was rejected because not every deployment target has it, and extracted text moves with the organization and removes cleanly on deletion. A large Word conversion library was too heavy for the runtime, so a small unzip and XML read handles Word files. A separate table for shared material would have duplicated the schema, so the shared base is a catalog with no project.

## Content studio

The content studio turns visibility gaps into articles and follows each one until AI answers cite it. The page has a list of recommendations, a library of articles and a monthly chart of how many were written, published and indexed. An article moves through the statuses brief, draft, ready, published and tracked.

There are three ways to start. The first picks a tracked prompt, which becomes the article's title and target. The second takes a title the person types. A model then proposes a buyer prompt for it on a best-effort basis: if the call fails, no proposal is shown, and an accepted proposal is added to prompt tracking and linked to the article. The third optimizes an existing piece, taken from pasted text, a URL or an uploaded file.

### Recommendations

Recommendations come from deterministic rules, not a model. They are recomputed after each visibility run, brand analysis, schema check, article generation and any change to an item. Each is stored per project under a stable key, so a dismissed recommendation stays dismissed and a row whose condition no longer holds closes by itself. Five rules exist:

- Write: a tracked prompt rated priority three or higher that has no article yet. A gap found by brand analysis can also add one, under the same key as the prompt's write row, so a prompt never has two.
- Publish: an article marked ready that has no live URL.
- Index: a published article whose URL has not been submitted, or that Search Console reports as not indexed. A pending submission is left alone.
- Optimize: an article published more than four weeks ago that no tracked answer cites, unless a revision of it already exists.
- Sponsor: a prompt for which ads were collected and none were shown. This one is informational.

Recommendations are sorted by a score: publish first, then index, brand analysis gaps, write rows by prompt priority and visibility gap, optimize, and sponsor last.

### Wizard and versions

Creating an item opens a five-step wizard: prompt, knowledge, style, brief and article. Steps can be visited in any order. The brief and every article body are stored as versions, and restoring an old version saves it as a new one, so nothing is lost. A brief the person saved is never replaced. If there is none when generation starts, a default brief is written from the title, style and chosen sources.

On the knowledge step the person picks documents. An excerpt of each is copied onto the item, capped per document, so later edits to the knowledge base do not change a draft. On hosted installs the excerpts together count against a per-plan character budget, and the step refuses a selection over it. Style presets set the article type: expert guide, how-to, comparison, FAQ answer or case study.

### Generation

Generation is one background model call, run once and never retried. The brief, the selected sources, the project context and the company profile are sent as untrusted data, and the article is written in the tracker's language, or the project's when there is no tracker. The model returns structured sections whose paragraphs cite the ids of the sources behind them. A paragraph or list item that cites no source that was actually sent is wrapped in an unverified marker, so a source id the model made up does not count. Any marker text the model writes itself is stripped before rendering, so only the renderer decides what is marked.

Optimize mode starts from the original text, split into numbered top-level Markdown blocks, and the list of readiness checks it fails. The model returns edits against those fixes: replace a block, or insert new Markdown after one. Code applies the edits, so every block no edit touches, including images, tables and links, stays verbatim. Invalid edits are dropped. New text that cites neither a sent source nor the original is marked unverified. Each applied edit is listed as a change with the check it addresses. Readiness is measured on the Markdown before and after. A result with fewer than 85% of the original's words, counted as the article checker counts them, fails the job and is not saved. The alternative was to have the model rewrite the whole article; that shortened imported text and dropped images, tables and links, so it lost.

### Billing and failure

Generation needs a model key. On hosted installs the app checks that the organization has enough credits for an estimated article, shows that estimate next to the Generate button, and returns it to agents, then claims one article allowance unit. The model call is billed at its actual cost. Only one generation can be active per item. If a job fails, or its workflow dies without reaching its failure step, the item is marked failed with a reason, the allowance unit is returned and earlier versions are kept. A dead job is found and failed the next time someone starts a generation, opens the item or loads the content page.

The agent tool runs the key, credit and allowance checks before it creates anything. If a later step refuses, it deletes the item it made. A refused request therefore leaves no brief behind, and the write recommendation reopens.

### Publishing, indexing and citations

The studio does not publish to a CMS. The editor copies or downloads the Markdown with the unverified markers removed, and the person posts it, then enters the live URL. The URL is normalized the same way answer sources are, so a citation of the page matches it. Requesting indexing sends published URLs to IndexNow, which Bing and other engines read. If Search Console is connected, the app then inspects each URL and records whether Google has indexed it, and without it the state stays submitted.

Citations are computed on read by matching the URL against sources in tracked answers, with no stored counter. A published article becomes tracked once an answer cites it, or once it targets a prompt and Google has indexed it. A revision started from a recommendation keeps the original's prompt and URL, so its citations carry over.

Agents get three tools: one to list recommendations, one to generate an article and one to read an item. Optimizing, publishing and requesting indexing exist only in the app.

Ranking recommendations with a model was rejected because it costs credits on every refresh and gives different results on identical data. A stored citation counter was rejected because it would drift from the answers it summarizes. Publishing directly to a CMS was left out for now, since it needs a connector for each platform.

## AI traffic

AI traffic shows which AI assistants, AI search crawlers, training bots and search crawlers visit the site, from the site's own request logs.

A person connects a site and receives a per-site token, shown once and stored only as a hash. The site's CDN or server then forwards requests to a public endpoint authenticated by that token. Two formats are accepted: Cloudflare Logpush, and a small JSON format sent by snippets for a Worker, Node, PHP or nginx. The endpoint keeps requests whose user agent matches a shared catalog of known bots and whose host belongs to the site, then verifies each one before counting it. Verification uses the operator's published address ranges or a forward-confirmed reverse lookup, depending on the bot. The visitor's address is used only for that check and is never stored. The endpoint stores a short-lived raw hit and a daily rollup that the charts read. Tokens can be rotated, and disconnecting a site removes its data.

The Overview, AI traffic and SEO crawlers tabs aggregate verified hits for complete days, with crawl health by status class. The Logs tab shows raw hits including unverified ones. Sitemap coverage compares a synced sitemap with each path's latest verified visit and marks it recent, stale or never visited. Google Analytics adds AI referral sessions, filtered to known assistant referrers, next to the bot data.

The bot catalog is shared with the readiness crawler check and the referrer filter, so the three cannot drift. Bots that publish no verification method are recorded as unverified and appear only in the logs.

A JavaScript tag was rejected because bots do not run scripts. Pulling Cloudflare's analytics API needs a customer token and lacks per-bot detail on every plan. Raw logs in object storage were not available everywhere and the questions asked need SQL. Third-party bot detection adds cost and sends visitor data outside. Matching user agents alone is easy to spoof. Storing last-visit columns on sitemap rows would drift from the rollup. Google Analytics custom channel groups need property administrator changes.

The feature is free and not plan-gated.

## AI ads

AI ads shows who advertises next to AI answers for tracked prompts. It is switched on per tracker and is off by default. When it is on, each Google AI Overview and AI Mode collection also reads the sponsored text and shopping items in the result already fetched, so it makes no extra provider call and costs nothing.

Each answer records whether ads were collected, so "not collected", "collected, none found" and "found" stay distinct. The page aggregates placements per engine and window: how many prompts are monetized, how many advertisers and creatives are active compared with the previous window, and which advertisers are new. An advertiser is a registered domain, a creative is a unique domain, title and URL, and a new advertiser is one first seen in the project within the window. A card points at prompts with no ads and opens prompt intelligence filtered to them.

Coverage is Google engines only. Other engines show as not collected until the provider exposes their ad blocks. History starts when the switch is turned on.

A separate ads data provider was rejected for unclear terms and added cost. Storing raw payloads so history could be rebuilt was rejected for size and retention. Buying ads from the app is out of scope.
