# Feature Specification: AI Visibility Growth Suite

**Feature Branch**: `001-ai-visibility-growth-suite`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "build the missing features presented on the screenshot alongside openseo core features" (15 reference screenshots of a competing AI-visibility product covering: Visibility overview / sources / answers, Ads, Prompt Intelligence, Brand analysis, AI Traffic, Website audits, Content, Schema, Knowledge & profile).

## Context

OpenSEO already ships the monitoring core these screens build on: AI visibility tracking (tracked prompts grouped by topic, per-engine answers, brand mentions and citations, cited sources, share of voice, competitors, visibility trend), prompt research, brand lookup, the technical SEO site audit, project memory (business context and competitors), Google Search Console, Google Analytics, rank tracking, IndexNow submission and reports.

This specification covers only what is **missing**: the capabilities that turn monitoring into a closed loop of *measure → diagnose → create → publish → index → re-measure*. Each capability below is an independent slice that delivers value alone and sits alongside the existing features in the same project. The product is built under OpenSEO's own name, design system and wording; the screenshots are a reference for capabilities, not a look to copy.

## Clarifications

### Session 2026-12-01

- Q: How should visits to the user's site be collected? → A: A log-forwarding integration for sites behind common CDNs, plus a small server-side snippet for other sites (FR-080).
- Q: Should OpenSEO show or sell paid placement offers on cited sources? → A: Out of scope for now (FR-095).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Richer visibility metrics on the existing AI visibility pages (Priority: P1)

A marketer who already tracks prompts wants to know not only *whether* the brand appears, but *how well*: its average position among the tracked brands an answer lists (its own brand and its competitors), a reach index that weights visibility by how much each engine is used, citation quality, the sentiment of each mention, which prompts changed most between periods, and the same metrics for each prompt group. On the answers list they filter by brand and sentiment; on the sources list they filter by period and see how many times each source is mentioned per engine.

**Why this priority**: It builds directly on data OpenSEO already collects, so it delivers value immediately and supplies the numbers that every later story (prompt health, recommendations, content impact) depends on.

**Independent Test**: With a tracker that has at least two completed runs, open the visibility overview and confirm that visibility, reach index, average position, sentiment and the largest movers are shown overall, per group and per engine, and that they match a hand count over the stored answers.

**Acceptance Scenarios**:

1. **Given** a project with completed runs in which the brand is listed third in one answer and first in another, **When** the user opens the overview, **Then** the average position shows 2.0 and the rank shows among competitors.
2. **Given** answers that mention the brand, **When** they are analysed, **Then** each mention carries a sentiment (positive, neutral or negative) and the overview shows the sentiment split for the period.
3. **Given** two periods of at least 7 days each, **When** the user opens "biggest changes", **Then** prompts are ranked by the absolute change in visibility. If either period is shorter, the panel explains why it is empty.
4. **Given** the answers list, **When** the user filters by "brand: mine" and "sentiment: negative", **Then** only answers that mention the brand negatively remain.
5. **Given** the sources list, **When** the user selects a period (7d, 14d, 1m, 3m, 6m, 1y, all), **Then** each source shows total AI mentions and a per-engine count for that period.

---

### User Story 2 - AI-readiness page audit (Priority: P1)

A site owner enters up to their plan's monthly number of URLs and gets a score per page from eight checks that predict whether AI assistants can read, trust and quote it: HowTo, Organization, Breadcrumb and FAQ structured data (each only where relevant to the page), content structure (headings, lists, answer-first paragraphs), crawlability for AI bots, authority signals (author, dates, sources, about/contact) and writing style (scored on reading age, with the share of question/answer phrasing shown next to it). Clicking a row explains what to fix. Past audits remain in a history.

**Why this priority**: It is self-contained, needs no prior tracking data and gives a new user a useful result on day one.

**Independent Test**: Audit one URL and confirm that a row appears with a pass, fail or not-applicable result for each check, a reading age, a style ratio, an overall score of passed over applicable checks, a fix explanation on click, and an entry in the audit history.

**Acceptance Scenarios**:

1. **Given** a page without Organization markup, **When** it is audited, **Then** the Organization check fails and the fix text says which markup to add.
2. **Given** a page for which a check does not apply (for example HowTo on a home page), **When** it is audited, **Then** that check shows "not applicable" and is excluded from the denominator of the score.
3. **Given** that the user has used 5 of 5 URLs this month, **When** they try to add another, **Then** the action is blocked with a message naming the limit and the date it resets.
4. **Given** several audited pages, **When** the summary loads, **Then** it shows the last audit date, passed checks, the most common missing check and the average reading age next to the recommended range.
5. **Given** an audit result, **When** the user exports it, **Then** they receive a CSV with one row per URL and one column per check.

---

### User Story 3 - Schema check, generate, deploy and re-check loop (Priority: P2)

A user enters a single page or a whole site, sees which schema.org types are present, which required or recommended fields are missing, and gets a prioritised recommendation. A generator produces ready-to-paste markup for the missing types, using the project's business profile, with step-by-step instructions on where to place it. The user marks it as deployed, and a re-check confirms whether the gaps have closed. Every check is kept in a history grouped by site.

**Why this priority**: It turns a commonly failed readiness check from Story 2 into a fix the user can apply. It depends only on page fetching and the business profile.

**Independent Test**: Check a page that has no markup, generate Organization markup, add it to a test page, re-check it and confirm the gap disappears from history and from the recommendation.

**Acceptance Scenarios**:

1. **Given** a site where 1 of 1 checked pages lacks schema, **When** the check completes, **Then** a technical recommendation "generate and deploy schema for the whole site" appears with a priority and the reason it matters now.
2. **Given** a recommendation, **When** the user chooses "Generate", **Then** they receive valid markup pre-filled from the business profile, plus placement instructions, and can download it.
3. **Given** generated markup, **When** the user marks it as deployed, **Then** the loop advances to "re-check", and a re-check that finds the markup marks the recommendation as resolved.
4. **Given** "whole site" mode, **When** the user starts a check, **Then** the pages are discovered from the sitemap or by crawling, within the plan's page limit, and grouped under the domain in history.

---

### User Story 4 - Prompt Intelligence: priority, health, fit and funnel coverage (Priority: P2)

A user managing tracked prompts sees, for each prompt and each group, a business priority (very low to very high), a prompt health rating (healthy, average, weak) with the factor that lowers it, a fit-to-business verdict against the business profile, and the funnel stage the prompt represents (awareness, consideration, comparison, decision). A matrix shows how many prompts each group has at each funnel stage and calls out the least covered stage. Prompts can be archived, restored or deleted in bulk, and filtered by tag, priority and health.

**Why this priority**: It helps users spend their tracking budget on prompts that matter, and it provides the priority signal the content recommendations in Story 7 use.

**Independent Test**: With 25 tracked prompts in 5 groups, open Prompt Intelligence and confirm that each prompt has a priority, health, funnel stage and visibility, citation and position columns, that the funnel matrix sums to 25, and that archiving a prompt removes it from the monitored count.

**Acceptance Scenarios**:

1. **Given** new prompts, **When** they are saved, **Then** each is classified with a priority, health, fit and funnel stage within one minute, and the "awaiting rating" count drops to zero.
2. **Given** a group with no decision-stage prompts, **When** the matrix loads, **Then** that cell is empty and the header names "decision" as the least covered stage.
3. **Given** that the user disagrees with a rating, **When** they override the priority or funnel stage, **Then** their value is kept and shown as set by the user.
4. **Given** selected prompts, **When** the user archives them, **Then** they stop being checked, their history is kept, and they appear under "Archive".

---

### User Story 5 - Brand analysis: sentiment and competitive context gaps (Priority: P2)

A user runs a brand analysis over the stored answers. It produces a sentiment trend over time, a competitive-gap chart by severity (critical >66, moderate 33–66, low <33), and a contextual gap table. For each topic the table shows the leading brand (with how many engines and what average position), a gap percentage, *why the leader wins* and *why our brand is missing*, all grounded in the answers and in the knowledge base. A consistency audit compares how AI describes the brand with the business profile and flags contradictions. Every run is saved to a history timeline.

**Why this priority**: It explains the *why* behind the visibility numbers and feeds concrete topics into content creation, but it needs tracked data to be useful.

**Independent Test**: With at least one completed tracking run, start an analysis and confirm that a history point appears, that the gap table lists topics with a leader, a gap percentage and both explanations, and that each explanation can be traced to specific answers.

**Acceptance Scenarios**:

1. **Given** that the user starts an analysis, **When** it would exceed the remaining plan allowance, **Then** it does not start and the page explains that the plan limit is reached.
2. **Given** a completed analysis, **When** the user opens a gap row, **Then** they see the supporting answers and can create a content recommendation from it.
3. **Given** an AI answer that states a fact contradicting the business profile (for example a wrong service area), **When** the consistency audit runs, **Then** the contradiction is listed with the answer that contains it.
4. **Given** no mentions of the brand at all, **When** the analysis runs, **Then** the sentiment and consistency panels say there is no data, instead of showing zero values.

---

### User Story 6 - Knowledge base and company profile (Priority: P2)

A user builds the material that content generation and brand analysis rely on. They complete the company profile, create catalogs (one per prompt group by default), upload documents (files, pasted text or URLs), and fill a per-catalog checklist of material types: hard numbers, case studies, service scope and audience, real source pages and differentiators. Catalogs live either in the project base, which is private to one project, or in the shared base, which is visible to every project in the organization. Deleted items go to a trash folder and can be restored. A three-step onboarding banner guides the setup.

**Why this priority**: It makes generated content specific to the business rather than generic. It is useful on its own as a repository of brand facts.

**Independent Test**: Create a catalog, upload two documents, move the catalog to the shared base, open a second project and confirm the catalog is visible there, delete a document and restore it from the trash.

**Acceptance Scenarios**:

1. **Given** a project with 5 prompt groups and no catalogs, **When** the user chooses to create catalogs, **Then** 5 catalogs are created, each linked to one group.
2. **Given** a catalog, **When** documents are added, **Then** the list shows each document's content type, character count, checklist coverage and update date.
3. **Given** a document larger than the plan's character allowance, **When** it is uploaded, **Then** it is rejected with the limit stated.
4. **Given** the shared base, **When** a member of a different organization uses the product, **Then** they never see it.

---

### User Story 7 - Content studio: recommendations, guided article creation and library (Priority: P3)

A user sees a prioritised list of recommendations derived from their data, each typed as write, publish, index, optimize or sponsor, with the prompt it relates to and why it matters. Starting a new article offers three paths: write for a tracked prompt (recommended), write from my own title (the system proposes a prompt to measure), or optimize an existing piece (paste text, give a link or upload a file). A five-step wizard (prompt, knowledge, style, brief, article) lets the user pick knowledge-base material while a coverage panel shows which material types are present, then pick a style, review a brief and generate the article. The library tracks each item from brief to draft, ready, published and tracked, with its publication URL, indexing state and the citations it has earned. A chart shows written, published and indexed counts over time.

**Why this priority**: It closes the loop and creates the most value, but it depends on Stories 1, 4 and 6 to produce content that is better than generic.

**Independent Test**: Start from a "write" recommendation, finish the wizard with one knowledge document, receive an article, mark it published with a URL, request indexing, and confirm that the library row moves through each status and that the recommendation disappears from the "write" tab.

**Acceptance Scenarios**:

1. **Given** 25 tracked prompts where the brand is absent, **When** recommendations load, **Then** each prompt without a matching article yields one "write" recommendation, ordered by priority.
2. **Given** the knowledge step, **When** the selected documents cover 2 of the 5 material types, **Then** the coverage panel shows 2/5 and names the missing types, and the user can still continue.
3. **Given** a generated article, **When** the user edits it and saves, **Then** the library stores the edited version and keeps the generated one in its history.
4. **Given** a published article with a URL, **When** the user requests indexing, **Then** the URL is submitted through the existing IndexNow capability and, where Search Console is connected, its index status is shown.
5. **Given** a published article tied to a tracked prompt, **When** later answers cite that URL, **Then** the citation count rises in the library and the item counts as "cited".
6. **Given** an "optimize" request with a URL, **When** the page is fetched, **Then** the user receives a revised version and a list of the changes, judged against the same eight readiness checks as Story 2.

---

### User Story 8 - AI and crawler traffic (Priority: P3)

A user connects their site so the product can see which AI assistants, AI agents, AI search crawlers and SEO crawlers visit it. The overview shows the latest AI visit, each platform's share of visits, visits over time compared with the previous period, insights, and, when Google Analytics is connected, sessions referred by AI assistants, engagement and top landing pages. The AI tab breaks visits down by type and company, lists the most visited pages, shows crawl health (2xx, 3xx, 4xx and 5xx rates with OK or warning badges and a problem table) and the pages ChatGPT fetched while answering users. The SEO crawlers tab does the same for search bots and shows sitemap coverage: every sitemap URL with when, and by which bot, it was last visited (recent, stale, never). A logs tab lists raw recognised hits, and a settings tab manages the connection.

**Why this priority**: It is the only evidence that AI systems actually read the site, but it needs the site owner to install a connection, so fewer users will use it right away.

**Independent Test**: Connect a test site, send requests with known AI and search bot user agents (from verified IP ranges where verification applies) to three URLs, one of which returns 404, and confirm that the visits, platform shares, page list, 4xx problem row and sitemap "last visited" values update after the next refresh.

**Acceptance Scenarios**:

1. **Given** that no visit has been recorded, **When** the overview loads, **Then** every panel shows an explanatory empty state and the "data until" date.
2. **Given** a request whose user agent claims to be a known bot but which fails that bot's published verification, **When** it is recorded, **Then** it is counted as unverified and excluded from the bot totals.
3. **Given** a synced sitemap of 29 URLs and no bot visits, **When** sitemap coverage loads, **Then** it shows 29 total and 29 never visited, and it can be filtered by status, period and bot and exported as CSV.
4. **Given** ChatGPT-User fetches of a page, **When** the AI tab loads, **Then** that page appears under "pages fetched by ChatGPT" with a fetch count and last fetch time.

---

### User Story 9 - Ads in AI answers (Priority: P3)

A user sees who pays to appear in AI answers to their tracked prompts, and where nobody does yet. For a selected engine and period, the page shows how many prompts returned ads (out of the tracked set), the advertisers, active ad creatives with the change from the previous period, and new advertisers. It also gives ready conclusions, for example "25 of 25 prompts still have no ads; the most free prompts are in the group *Choosing a marketing agency*", with a link to the free prompts. Ads are recorded from the moment tracking is enabled.

**Why this priority**: AI answer ads are new and appear only on some engines and in some markets, so for many users this will start with an empty state. It reuses the existing answer collection.

**Independent Test**: With ad tracking enabled and a run on an engine that returned a sponsored block, confirm that the advertiser, creative and prompt are listed. With no ads, confirm that the empty state and the "free prompts" conclusion appear.

**Acceptance Scenarios**:

1. **Given** a run where no prompt returned an ad, **When** the page loads, **Then** monetized prompts shows 0 of N, and the empty state explains that the category is not monetized yet and that earlier runs cannot be reconstructed.
2. **Given** an advertiser seen for the first time in the period, **When** the page loads, **Then** that advertiser is counted under "new advertisers".
3. **Given** an engine that does not show ads, **When** it is selected, **Then** the page says that ads are not collected for that engine.

---

### Edge Cases

- A project with no tracker, or a tracker with no completed runs: every page built on answers shows a guided empty state that links to setup, never zeros presented as results.
- Plan limits reached mid-action (audit URLs, analysis runs, generated articles, document characters): the action is blocked before any cost is incurred, and the page states the limit and when it resets.
- An engine that is down, or a failed collection for part of a run: metrics are computed only from completed answers, and the count of excluded answers is shown.
- A page that cannot be fetched for an audit or schema check (timeout, blocked, non-HTML, private address): the row is marked "could not be checked" with the reason and does not count toward the monthly URL limit.
- A brand name that collides with a common word: sentiment and position use the existing matching rules, so false mentions are not inflated.
- Prompts in non-English markets: classification, sentiment, gap explanations and generated content use the tracker's language.
- Deleting a catalog that existing articles used: the articles keep a snapshot of the material they were generated from.
- Moving a catalog from the project base to the shared base when another project already has one with the same name: the user must rename it before the move completes.
- Traffic connection removed or tampered with: data stops at the last valid hit, and the page says so instead of reporting zero traffic.
- Bot user agents spoofed by scrapers: they are excluded through verification where the bot operator publishes a way to verify it, and marked unverified otherwise.

## Requirements *(mandatory)*

### Functional Requirements

**Shared**

- **FR-001**: Every new capability MUST be scoped to a project and to the organization that owns it, and MUST be accessible only to members of that organization, using the same access rules as existing project features.
- **FR-002**: Every new page MUST support the existing project switcher, engine filter and date range filter where its data varies by engine or time.
- **FR-003**: Every action that consumes paid resources (AI generation, page fetching, analysis) MUST check the plan allowance or credit balance before starting, show the expected cost when it is not trivial, and block the action with a clear message when the allowance is exhausted.
- **FR-004**: Every list and table MUST support search, sorting by its key columns and CSV export.
- **FR-005**: Every capability MUST be available in both hosted and self-hosted deployments. Capabilities that need a third-party key MUST degrade to an explanatory state when the key is absent.
- **FR-006**: New capabilities that are useful to agents (audit, schema check, prompt intelligence, brand analysis, recommendations, content generation, traffic summaries) MUST also be exposed as MCP tools with the same access and billing rules.

**Visibility metrics (Story 1)**

- **FR-010**: The system MUST compute, per period, per engine, per prompt group and per prompt: visibility (% of answers that mention the brand), reach index (visibility weighted by each engine's market share), average position (the brand's rank, by first mention, among the tracked brands in an answer, 1 = first) and citation rate.
- **FR-011**: The system MUST classify the sentiment of every brand mention as positive, neutral or negative, and the citation quality of every brand citation (for example primary source, supporting source, passing mention).
- **FR-012**: The system MUST rank prompts by the change in visibility between the selected period and the previous period of equal length, and MUST require at least 7 days in each period.
- **FR-013**: The answers list MUST be filterable by brand (mine, a competitor, any) and by sentiment, and grouped by date and prompt.
- **FR-014**: The sources list MUST show, per cited URL, total AI mentions and a per-engine count for the selected period. When a third-party SEO data source is configured, it MUST also show estimated monthly visits and a domain rating.

**AI-readiness audit (Story 2)**

- **FR-020**: Users MUST be able to audit one or more URLs against eight checks: HowTo, Organization, Breadcrumb and FAQ structured data; content structure; AI crawlability; authority signals; and writing style. The style check passes when the page's reading age falls in the recommended range for a general audience. The question/answer style ratio is shown with each result but does not affect pass or fail.
- **FR-021**: Each check MUST return pass, fail or not applicable, and a fix explanation. The page score MUST be passed checks over applicable checks.
- **FR-022**: The system MUST enforce a monthly URL allowance per plan and show its usage on the page.
- **FR-023**: The system MUST keep the audit history with date, status, URL count, duration and passed checks, and MUST let users reopen any past audit.

**Schema loop (Story 3)**

- **FR-030**: Users MUST be able to check schema.org markup for a single page or a whole site. The check MUST list the types found, their missing required and recommended fields, and parse errors.
- **FR-031**: The system MUST generate valid markup for missing types, pre-filled from the business profile, with placement instructions, and MUST make it downloadable.
- **FR-032**: Recommendations MUST move through the stages check, generate, deploy and re-check. Users MUST be able to mark a recommendation as deployed, and a re-check that confirms the fix MUST resolve it.
- **FR-033**: Check history MUST be kept and grouped by site, with filters by result and by type.

**Prompt Intelligence (Story 4)**

- **FR-040**: The system MUST assign each tracked prompt a business priority (5 levels), a health rating (3 levels) with the factor that lowers it, a fit-to-business verdict and a funnel stage (awareness, consideration, comparison, decision), using the business profile.
- **FR-041**: Users MUST be able to override priority and funnel stage. Overrides MUST persist and be marked as user-set.
- **FR-042**: The system MUST show a matrix of prompt counts per group and per funnel stage, and MUST name the least covered stage.
- **FR-043**: Users MUST be able to archive, restore and delete prompts in bulk. Archived prompts MUST keep their history and MUST NOT be checked or billed.

**Brand analysis (Story 5)**

- **FR-050**: Users MUST be able to start a brand analysis over stored answers for the selected period. Each run MUST be saved with its timestamp, shown on a history timeline, and its estimated duration shown before it starts.
- **FR-051**: Each analysis MUST produce a sentiment trend, a count of competitive gaps by severity band, the number of distinct topics, unique leaders and contextual gaps, and a contextual gap table: topic, number of prompts grouped, leading brand with engine coverage and average position, gap %, why the leader wins, and why the brand is missing.
- **FR-052**: Every gap explanation MUST link to the answers that support it.
- **FR-053**: The consistency audit MUST list statements in AI answers that contradict the business profile.
- **FR-054**: Users MUST be able to turn a gap row into a content recommendation.

**Knowledge base (Story 6)**

- **FR-060**: Users MUST be able to edit a company profile that both the knowledge features and the existing project memory use, without duplicating the same facts in two places.
- **FR-061**: Users MUST be able to create, rename, nest and delete catalogs, and add documents to them as file uploads, pasted text or URLs. Supported file types are at least PDF, DOCX, TXT, MD and HTML.
- **FR-062**: Each catalog MUST belong to either the project base (one project) or the shared base (all projects in the organization), and users MUST be able to move catalogs between the two.
- **FR-063**: Each catalog MUST show its coverage of five material types: hard numbers, case studies, service scope and audience, source URLs, and differentiators.
- **FR-064**: Deleted catalogs and documents MUST go to a trash folder for 30 days, and users MUST be able to restore them from it.

**Content studio (Story 7)**

- **FR-070**: The system MUST produce prioritised recommendations of the types write, publish, index, optimize and sponsor, each with the related prompt or URL and the reason. Recommendations MUST update when their underlying data changes.
- **FR-071**: Users MUST be able to start an article from a tracked prompt, from their own title (the system proposes a prompt to measure, which the user may accept or skip), or by optimizing existing content (pasted text, a URL or an uploaded file).
- **FR-072**: Article creation MUST follow the steps prompt, knowledge, style, brief and article. The knowledge step MUST show material coverage and a character budget, and the user MUST be able to edit the brief before the article is generated.
- **FR-073**: Generated content MUST draw facts only from the selected knowledge material, the business profile and cited public sources, and MUST mark any claim that it cannot ground.
- **FR-074**: The library MUST track each item's status (brief, draft, ready, published, tracked), author, related prompt, publication URL and date, indexing state and citation count, and MUST support bulk indexing requests.
- **FR-075**: The page MUST chart written, published and indexed items per month for the selected range, along with the indexation rate.

**AI and crawler traffic (Story 8)**

- **FR-080**: Users MUST be able to connect a website so that bot visits are recorded with timestamp, bot, operator, category (AI assistant, AI agent, AI search crawler, SEO crawler), path, HTTP status, redirect target and response time. Visits MUST be collected through a log-forwarding integration for sites behind common CDNs, plus a small server-side snippet for sites that aren't. A JavaScript tag alone is not enough, because most bots don't run JavaScript.
- **FR-081**: The system MUST classify bots from a maintained catalog and MUST verify bots against their operators' published verification where it exists.
- **FR-082**: The system MUST show totals, unique pages, average visits per day with peak, platform shares, most visited pages, visits over time compared with the previous period, and crawl health per status class with OK or warning thresholds and a problem table.
- **FR-083**: The system MUST list pages fetched by ChatGPT-User (and equivalent on-demand assistant fetchers), with fetch counts and the last fetch time.
- **FR-084**: The system MUST sync the site's sitemap(s) and show, for each URL, its last modification date, last bot visit, last bot and coverage status (recent, stale, never), with sync, export and remove actions.
- **FR-085**: When Google Analytics is connected, the overview MUST show sessions referred by AI assistants, engaged sessions, engagement rate, average session duration, key events, referral sources and top landing pages.
- **FR-086**: Data MUST refresh at least daily, and pages MUST show the "data until" date.

**Ads in AI answers (Story 9)**

- **FR-090**: When ad tracking is enabled, the system MUST record sponsored content that engines return alongside tracked prompt answers: advertiser, creative text or link, engine, prompt and date.
- **FR-091**: The page MUST show monetized prompts (count and % of the tracked set), advertisers, active creatives with the change from the previous period, and new advertisers, plus generated conclusions that link to the affected prompts.
- **FR-092**: Engines or markets that do not return ads MUST be labelled as not collected, not as zero ads.

**Source placement offers (from the sources screen)**

- **FR-095**: Paid placement offers on cited domains (sponsored articles or links) are out of scope for this version. The sources list MUST NOT show or sell placement offers. The "sponsor" recommendation type in FR-070 only points out prompts that have no ads yet (Story 9) and never brokers a purchase.

### Key Entities

- **Mention analysis**: Per brand match in an answer, the sentiment, citation quality and list position. Extends the existing brand match.
- **Prompt classification**: Per tracked prompt, the priority, health and its limiting factor, the fit verdict, the funnel stage, and which values the user overrode.
- **Readiness audit / readiness result**: A batch of URLs with its status and duration, and per URL the eight check outcomes, reading age, style ratio, score and fix notes.
- **Schema check / schema recommendation**: A checked URL with the types found and its issues, and a site-level recommendation with its loop stage, priority, generated markup and deployed/resolved dates.
- **Brand analysis run / context gap**: A timestamped run with sentiment and severity aggregates, and per topic the grouped prompts, leader, gap %, both explanations and supporting answers.
- **Knowledge catalog / knowledge document**: A catalog in the project or shared base, optionally linked to a prompt group, with material coverage. A document has its type, extracted text, character count, coverage tags and trash state.
- **Company profile**: Business facts shared with the existing project memory.
- **Recommendation**: Its type, related prompt or URL, reason, priority, source (visibility, gap, schema, readiness) and status.
- **Content item**: An article with its versions (brief, generated, edited), the knowledge snapshot it used, style, status, author, publication URL, indexing state and earned citations.
- **Traffic connection / bot visit / bot catalog entry / sitemap URL**: The site connection and its state; individual recognised hits; known bots with operator, category and verification method; and sitemap entries with their coverage status.
- **Ad observation / advertiser**: Sponsored content seen with an answer, and the advertiser it belongs to, with its first-seen date.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new user with a website and no tracking history gets a complete AI-readiness result for one URL in under 2 minutes from first opening the audit page.
- **SC-002**: Visibility, reach index, average position and sentiment figures match a manual count over the same stored answers in 100% of sampled cases.
- **SC-003**: 90% of users who start the article wizard from a recommendation reach a generated article without leaving the flow.
- **SC-004**: At least 80% of statements in generated articles can be traced to selected knowledge material, the business profile or a cited public source, and every untraceable claim is marked.
- **SC-005**: After a user deploys generated schema markup, a re-check confirms the fix in the same session in at least 95% of cases where the markup was added correctly.
- **SC-006**: Bot visits from a connected site appear on the traffic pages within 24 hours, and requests from spoofed user agents of verifiable bots are excluded in at least 99% of cases.
- **SC-007**: No paid action ever runs past an exhausted allowance. Zero billing overruns appear in a month of usage.
- **SC-008**: Within 60 days of release, at least 30% of active projects with AI visibility tracking use at least one of: brand analysis, content studio or the readiness audit.
- **SC-009**: Content items published through the studio that relate to a tracked prompt show a measurable change in that prompt's visibility or citation count within 8 weeks for at least 25% of items.

## Assumptions

- The product keeps OpenSEO's name, visual language and English UI. The Polish copy in the screenshots is reference only, and translation is out of scope.
- The existing answer collection, brand matching, competitor list, project memory, site audit fetching rules (including private-address protection), IndexNow, Search Console and Google Analytics integrations are reused rather than rebuilt.
- AI-derived classifications (sentiment, priority, health, funnel stage, gap explanations) use the AI model access the deployment already has. Self-hosted users bring their own key, as they do today.
- Plan allowances (monthly audit URLs, analysis runs, generated articles, knowledge characters) are set by the billing configuration. The numbers in the screenshots (5 URLs, 600,000 characters) are examples, not requirements.
- Engine market-share weights for the reach index come from a maintained public estimate and are shown to the user.
- Direct publishing to a CMS is out of scope for this version. Users publish by copying or downloading the article and then entering its URL, and CMS connectors can follow later.
- Ads are collected only for engines and markets where the answer data source returns sponsored content, and history starts when tracking is enabled.
- Guided-tour banners, the "guide me" helper and notifications shown in the screenshots are covered by OpenSEO's existing onboarding and are not specified here.
- Each user story will become its own plan, tasks and pull request, in priority order, so this specification can be delivered incrementally.
