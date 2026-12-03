# Growth actions and the content plan

The AI visibility growth suite and the site audit, schema and content tools each find things worth doing. Before this feature every finding lived on its own page with its own status. Growth actions put them in one list of work per project: keep or dismiss a proposal, assign it, take the next step, and later see whether the numbers moved. The content plan builds on the same list. It groups keyword demand into topics, lets a person accept topics, and spreads the accepted ones over a calendar of articles.

Each capability is a page in the app, and most have matching agent tools. The sections below cover the foundations the actions share, then each capability in turn. Work that has not shipped is listed at the end.

## Shared foundations

### Identity and duplicates

An action is keyed by the problem and its target, not by the thing that reported it. The key is built in one place and has a fixed form per kind of work: content for a prompt, optimize for a page, indexing for a page, schema type for a page or the site, technical issue type for a host, outreach for a cited page, facts for a prompt and the contradicted section. Page keys drop the scheme, `www`, the hash, trailing slashes and tracking parameters, and own pages are first followed through the latest audit's redirects and canonical tags. Each source row maps to exactly one action. When several sources report the same problem on the same target, they attach to one action, and sources never move to another. A person or an agent creating an action whose key exists gets the existing action back and an "already exists" flag. A person or an agent can add targets to an action that has none. If a person or an agent created it, it then takes the key of that target. The edit is refused when another action has that key.

One action per source row would show the same problem two or three times. Fuzzy or model matching is not repeatable. One action per page would hide separate problems on the same page.

### Import

The list is computed from the existing source tables, which stay the source of truth. A sync reads them, works out the candidate actions and writes only the differences, so it is idempotent. It runs before every list or detail read in the app and over MCP, right after a person changes a source (closing a content recommendation, dismissing or deploying a schema recommendation), and once a day for projects that have kept, finished or dismissed actions. A sync calls no model and buys nothing.

Hooks in each background job were rejected because they spread wiring over five workflows, still need a backfill for existing projects, and would pull action code into the lean audit worker. A daily job alone leaves lists stale. Database triggers are not portable between SQLite and Postgres.

Known limit: a problem that is resolved and returns between two syncs is not seen as a return.

Not every source in the original design is imported. Today the importers cover content recommendations, schema recommendations, completed site audits, checked cited pages, accepted content topics and brand statements from brand analysis. AI visibility gaps and drops, search and rank losses, readiness failures, bot errors and setup suggestions are not imported. A growth analysis proposes them, as described under Growth analysis.

Brand statements are grouped by prompt and contradicted section, because each analysis stores its statements anew and may word them differently. Only the newest completed analysis that checked statements counts. A statement it no longer reports is withdrawn, not resolved: the analysis reads only a few sentences of each answer, which proves no correction. The evidence is marked as estimated because a model judged the contradiction.

### Lifecycle

An action is Proposed, Open, In progress, Done, Measured, Dismissed or No longer applies. A person moves it with a few buttons: keep or dismiss a proposal, start, mark done, move back, dismiss, reopen. The system also moves actions: a proposal whose problem is gone becomes No longer applies, a kept action whose problem was solved becomes Done, and an action whose solved problem is found again returns.

Every change is one conditional write. It updates the status only if the action is still in the status the caller saw, and records the history event in the same write. If the guard matches nothing, another change won. The caller re-reads, retries once from the new status if the move is still legal, and otherwise reports the action as skipped without failing the call. Last write wins would lose history, and row locks are not available on every database the app runs on.

### Two-way status

Closing an action is mirrored to the content or schema recommendation it came from, and closing the recommendation closes the action, so the two views cannot disagree. A recommendation that a person closed is reopened when the action is reopened. One that a refresh closed stays closed, so the next refresh cannot undo the reopen.

For content, solved means published: a kept Content action, open or in progress, is completed when its linked article is published, whatever its sources report, and a later status change by a person stands. Publishing it again after it went back to draft counts as a new publication. For schema, marking the action done records that markup was deployed and shows "Deployed, awaiting re-check". It starts no check, unlike Mark deployed on the Schema page, which re-checks at once. A person closing a source is not the same as a solved problem, so each source row carries a state: still reported, closed by a person, resolved, or withdrawn (no longer reported but not solved). When all sources are resolved, a kept action is completed with "Resolved automatically" and a proposal becomes No longer applies. A source whose finding was deleted without being resolved blocks that completion, because a deleted finding proves nothing. A solved finding outranks an analysis signal only when both report the same problem, so a lagging signal does not hold the action open. That is every kind of work except Optimize, whose key collects different problems of one page: a solved recommendation does not complete an Optimize action with an open drop. A person closing a finding at the source closes its action over any signal. When sources are only withdrawn, a kept action stays and is labelled "No longer reported".

A single status table for all sources would replace the sources of truth. A one-way sync would let the two lists drift.

### Scoring and returns

Opportunity is ranked by fixed rules, never by a model. Three factors in the range 0 to 1 are combined with fixed weights: demand, gap to the leader and business value. A missing factor takes a neutral value and lowers a confidence term, and a small sample lowers it further, so thin data ranks lower than the same values with full data. The opportunity maps to High, Medium or Low by absolute thresholds, and an effort factor adjusts the score used for ordering. Absolute thresholds mean an action's level does not change because unrelated rows changed.

Search Console feeds the score of actions backed by a content topic, through the topic's demand, and of page actions that a growth analysis proposes from it. Google Analytics key event rates feed the business factor of page actions in the analysis. Other actions from the import use neither. Their demand and gap come from answer data, prompt priority, audit severity and page counts, and the business factor uses prompt priority and the project's key pages. Missing factors read as neutral.

A dismissed action comes back to Review only when its solved problem returns, or when its opportunity rises at least one level above what it was when dismissed. A Done or Measured action returns to Open only when a problem that was really solved is detected again. Still being detected without a prior resolution never reopens anything, and the row only shows "Still detected". Actions backed by a content topic do not return from Dismissed because of a topic's score.

An analysis signal is solved only when a full read measures its target as healthy. This holds in every status, so a kept action completes, and a dismissed or finished action returns when the problem is found again. A kept Content action is the exception: its signal is only withdrawn, because for content solved means published. A failed, skipped or cut-off read resolves nothing.

A drop (in positions, clicks, rankings, visibility or citations) that a later read no longer finds may only have slid out of its window, so that alone withdraws it. It is solved when today's value is back at the level of the window before the drop was reported. That level is stored as an evidence row of the signal, "before the drop", and does not slide down while the drop is reported again. Only a better earlier value or a new drop after a solved one replaces it. The tolerance is half of the threshold that defines a drop, so an action does not flap at the threshold: at least 85% of the clicks, 2.5 places in Search Console, 2 places in rank tracking, 10 points of visibility or citation rate. A drop stored without a reference is never resolved, only withdrawn.

The proof needs comparable data. Search Console needs a full read and 100 impressions. AI answers need 10 answers on each side, no failed answer today, and an answer today for every combination of engine, market and brand in the reference window. Rank tracking needs every dropped keyword in the newest run, found in the results. A missing value or a small sample proves nothing, so a small AI tracker may never prove a drop solved. More than 25 dropped keywords on one page store no usable reference.

Bot errors are solved when a full read of the last 28 days shows at least 3 counted bot visits, the number that reports an error, to every page of the signal and no 4xx or 5xx answer on any of them. A redirect counts as working. A page the bots stopped requesting proves nothing, and neither does a signal with 25 stored pages, because its list may be cut.

Known limit: an edited market of a rank tracker or another Search Console property is not noticed, so the comparison can be unfair. The rules that report a drop have the same gap.

Comparing two sliding windows lost because a lasting drop disappears from them. Storing only the date of the reference window lost because Search Console would need one more read for each old drop.

A person's edits to the title, theme, reason and steps, or to opportunity and effort, are kept in later refreshes, while the score, evidence and targets keep updating. Targets a person added are marked as such and stay, also when a later finding brings its own.

Percentile scoring was rejected because levels would move when unrelated rows changed. Letting a model rank was rejected because it is not repeatable and cannot be explained from the evidence.

### Evidence and deletion

Each action stores a short snapshot of its evidence: label, value, period, sample size, engines, and whether the value is measured or estimated. For a brand statement the sample is the number of answers that contain it. Links back to the source row or the answer are optional, so deleting an audit or an answer does not delete finished work. A link that has been lost is shown as Removed. Targets keep a label snapshot as well. Cascading deletes would lose history, ids without foreign keys would break normalization, and a JSON snapshot of the whole source would be hard to query.

### Assignees

The people an action can be assigned to depend on how the install authenticates. Hosted and password installs use organization members, Every App uses the gateway's member list, and Cloudflare Access and local installs use the installation's accounts. The assignee is validated on write and stored without a foreign key, because an Every App member may not have an account row yet. When a member list loads successfully, people who left are cleared from their actions. A failed load clears nobody. The gateway's team call was rejected because it refuses on Every App and exposes pending invitations. A foreign key to the member table does not exist in two of the modes.

### Untrusted text and paid runs

Pages, answers and competitor text are untrusted. For topic grouping and outreach drafts, a model returns only structured text fields, receives no tools, and is told that everything it reads is data. Numbers on actions, topics and analysis results come from stored evidence, never from model text. An agent with tools was rejected for these tasks as an injection risk and as not repeatable. The AI Agent chat does have tools. A person drives it, and approval guards the listed ones, as described under AI Agent.

Every paid background run shows an estimate first. The person confirms an upper limit, the run checks the limit before each purchase, and a run that reaches the limit or runs out of credits stops and keeps the partial result. The cost and limit of a run show as credits on hosted installs and as provider dollars elsewhere. If the price has risen since the estimate was shown, the new price is shown and nothing starts. Paid steps run once and are never retried, since a lost reply may have been charged. Free steps retry normally. Lookups made from the chat are covered under AI Agent.

### Agent confirmation

Free status changes over MCP need no confirmation. A step that is externally visible or may spend money previews its effect when called without `confirm: true`, and acts only when called again with it. Paid runs also take a cost limit. In the app's own chat, the person's approval of a call takes the place of `confirm`. Bulk keep in the app is not treated as a confirmation. MCP elicitation was rejected because many clients do not support it. The older tools keep their existing contract so agents already using them do not break.

## Actions page

The page has five tabs: Review for proposals, Tasks for kept work, Issues for audit findings, Analysis for ranked proposals and Impact for results. Reading it is free and needs no model key.

Review groups proposals by theme, best opportunity first, with search and filters, keep and dismiss per item, per theme and for the filtered list, and an evidence panel per item that shows the factors behind the rank. Keeping acts at once. Dismissing a group or everything asks first. Sorting by another column and the CSV export work on the whole filtered list.

Tasks is a table with status, assignee and due date edited in the row, a side panel with the next step, history and evidence, and a form to create or edit an action. Creating checks the key first, so an existing action is opened instead of duplicated. Opportunity and assignee filters and sorting run in the app on the loaded list, and the agent list tool does not offer them.

## Audit issues

The newest completed audit per start host is the source. There is one action per issue type and host, with the page count from a grouped query, and up to 25 affected pages saved on the action. Page lists are read live from the audit. Audits finish in a separate lean worker, so no action code runs there and the action layer reads audit data as it is.

An issue missing from a newer audit counts as resolved only if that audit proves it: it is complete, for the same host, did not stop early, excluded no paths, read at least one page, and met no blocked, failed or server error pages and no suspected need for JavaScript rendering. Otherwise nothing changes. A source ignores audits older than its last sighting, so deleting the newest audit revives nothing and one host never hides another.

The Issues tab lists the same audits as a table, with severity, host, page count, the linked action and a CSV export. One action per page was rejected because it floods the list. Copying issue rows would leave stale duplicates.

## Next steps and re-checks

Each type has one next step.

- Content and Optimize start an article from the linked prompt, topic or page and open the wizard. Starting is free and writing is paid. Starting twice leaves one article, because the claim on the action's article is conditional.
- Technical lists the affected pages with a fix instruction and a re-check.
- Schema opens the Schema page, or a generation form prefilled for the type, and offers a re-check.
- Indexing lists every URL and submits them through IndexNow and, for articles, Search Console inspection.
- Facts shows a statement, an answer and its sources, so the person can correct the sources and mark the action done. An action from a brand analysis shows the exact statement, its own answer and the section it contradicts. Any other Facts action shows the closest stored answer that names the brand for the linked prompt.
- Outreach has its own panel, described below.

A technical re-check fetches the affected pages and runs the same page checks the audit runs, without a crawl. It is allowed only for an explicit list of issue types that one page can decide, and only up to 50 pages. It is not offered when the audit rendered JavaScript. If no page reports the problem, the action is done. If some do, the status is unchanged and the count is shown. If a page cannot be read, nothing is proven: the status is unchanged and the reason is shown. Redirects, script-built pages and pages cut off at the size limit count as unreadable. For broken and server-error pages, a redirect to a working page counts as fixed, and a cut-off page still counts as loaded. If the audit changes while the re-check runs, the re-check fails. Other issue types point the person to a new site audit, whose sync decides.

A technical action whose only signals come from an AI readiness check is re-checked the same way, page by page, with the readiness check's own rules. It is free, covers 1 to 50 pages and never renders a page. It also reads pages of the action that the last check could not judge. A page where the check no longer applies fails the re-check with that reason. There is no re-check for `crawl`, because a robots.txt that does not load reads like one that allows everything, for more than 50 pages, or when the list of results was cut off. Bot errors have none either, because bots can be blocked where a plain fetch is not. Their step points to AI traffic. An action a person created has no finding to check again, so it has no re-check.

A schema re-check asks first, because a page that needs JavaScript rendering may use rendering credits on hosted installs. A schema action with no recommendation uses the schema page check for the schema type in its key, and completes only when every page of the action was read and passes. One page check reads a page and its home page, so an action with other pages has no re-check. A page that redirects to another page was not read, so it fails the re-check; a change of scheme, `www` or trailing slash is the same page. If the problem was reported again after the check started, the re-check fails.

A full audit per re-check would be slow, and trusting the person's word would remove the point of the check.

## Cited pages and outreach

The Citations tab of Prompt Tracking has a Brand check view. Cited pages are classified without a model, and the first matching rule wins:

1. Own and competitor domains, and known social, video, encyclopedia and forum hosts, are Other.
2. A host in a maintained directory list is a Directory.
3. A title that reads like a "top N", "best" or ranking list, in English, Polish, German, Spanish, French or Italian, is a Listicle.
4. A path that only looks like a list or directory stays Unknown until a page check finds repeated item headings or many distinct external domains.

Only pages cited in at least two answers over 90 days are considered, up to 200. A person can change a class, and the choice is never overwritten. Other and Unknown share one label in the app.

The page check is free. It fetches with the same safeguards as readiness audits, converts the page to text and looks for the brand and each tracked competitor, counting a link to the brand's domain as a mention. A page that cannot be fetched, is built by script, or is too large is reported as could not be checked. Brand missing is only reported when the page was read in full. Pages are never rendered, because that could cost credits. It runs after tracking runs and on demand, at most 25 pages at a time, and rechecks pages after 30 days. Automatic checks cover lists, directories and list-like addresses. Other unknown pages are only read on request.

An Outreach proposal exists for a listicle or directory that was checked, names at least one tracked competitor and leaves the brand out. If a later check finds the brand, the action completes. If no answer cites the page for 90 days or its class changes, a proposal is withdrawn and a kept action stays.

The proposal stores the page, the citation count and up to three citing answers, the newest per prompt and engine. The panel shows the page, the last check, the competitors, recent answers citing it, and an editable message. The message starts from a template, which works with no key. It exists in Polish and English only, and a project in any other language gets the English one. A person can also ask a model for a draft. A draft needs a key without a custom base URL, because the price cannot be capped there, and the panel says which of the two is missing. It is one paid call with no retry, limited in length, in the project language, and it replaces the current text after confirmation. The model receives the brand, the page address, title and domain, the competitors and the business overview and positioning. It does not receive the page's text. The app never sends the message. The person copies it and sends it.

Classifying with a model is not repeatable. A search results or backlink provider would add paid calls the feature does not need.

## Impact

When an action becomes Done, by hand or automatically, and it has a prompt, page or keyword target, the app records starting values. An action without a target is listed as Not enough data, because no prompt, page or keyword is linked. Actions finished before this existed have none. Checkpoints follow at 2, 4 and 8 weeks. Each compares the same number of UTC days on both sides: the days ending on the completion day against the days starting on the next day. Reopening an action and finishing it again starts a new baseline, and the old one shows as an earlier completion.

| Target | Metrics | Source |
|---|---|---|
| Prompt | Visibility and citation rate | Stored answers, only from engines that answered in both periods |
| Page | Clicks, impressions, average position | Search Console |
| Keyword | Tracked rank | Rank checks in the tracker of the project's own domain |

Each side needs a minimum amount of data, otherwise the checkpoint closes as Not enough data with a plain reason: too few answers, too few impressions, no rank check on one side, Search Console not connected or not reachable, the target was removed, the prompt names the brand, nothing is linked, or the action was reopened. Missing values are shown as missing and never as zero. Branded prompts have no visibility value, and the checkpoint says so instead of showing a sample of 0. Google Analytics is not used.

Prompt and keyword starting values are written with the completion, so later retention or disconnection cannot remove them. Search Console data lags, so its starting values are marked provisional and are refreshed when the completion day is a few days old. A daily job reads the values when a checkpoint is due, one day after the window for prompts and keywords and a few days after for pages. It is free and never starts a paid collection. If Search Console is not connected on the due day, that page checkpoint closes for good, and connecting later does not reopen it. Other Search Console failures retry daily for a week. The first compared checkpoint moves the action from Done to Measured, and later checkpoints are still added.

The page says what it shows: the change after the action, over equal periods before and after, and that other changes can affect the values too. It never claims cause, and it uses no colors or arrows that imply one.

A single fixed window was rejected because a tracker that runs monthly would rarely have data in it. Computing the before values later would lose them if the data was pruned or disconnected.

## Growth analysis

A growth analysis is started by a person in the app or by an agent over MCP. It reads twelve sources, each on its own, so one failure makes the run partial and loses only that source. Search Console and Google Analytics are read live, the rest from stored data. It starts no checks and buys nothing. The confirmed estimate is the run's limit. No separate limit is asked for.

Rules select and rank the proposals and write their text. A run adds at most ten new or returned proposals, and analysis proposals still waiting in Review count toward the ten, so repeating it on unchanged data adds nothing. The top steps are the best three of all active actions, including imported and kept ones. A small sample lowers the score and is labelled, but does not hide the proposal. With no data at all, the analysis proposes what to set up.

Signals use the same action keys as the import, so a signal and an imported finding of one problem share an action. When both exist the import decides, because two judges would make the rating flip and return dismissed work on unchanged data. On an Optimize action the analysis still adds its signals and their evidence, because they are other problems of the page, but leaves the rating and text to the import. A finished or dismissed one only takes signals it already had. A signal that a later full read measures as healthy is resolved: a page above the striking-distance range, an answer gap that closed, a passing readiness check (not a crawl one) or schema check, a drop back at its level from before the report, or pages that bots read without errors again. A signal that the read merely no longer finds is withdrawn, never resolved. Every signal of a kept Content action is only withdrawn too. A failed, skipped or cut-off read resolves and withdraws nothing. Setup suggestions resolve once the source exists.

A project has one active run at a time. A run that stops becomes interrupted and can be resumed. Past results keep a snapshot of each proposal's title, rank and score, while its status and evidence are live.

Letting a model choose the proposals lost for the same reasons as letting one rank them, given under Scoring and returns.

## AI Agent

The AI Agent is a chat in the Overview navigation. It uses the same tool definitions as MCP and is bound to one project. Chats are private to the person who made them.

Tools that write an action, start or schedule paid work, or are visible outside the project are on one list by name, and a call to one waits for approval. Two of them, the growth analysis and source domain metrics, ask only when a cost limit is passed, because without one they only return an estimate. The server computes the effect and cost on the approval card, never the model. One approval covers one call with its exact arguments, and nothing is remembered for later calls. Declining runs nothing. An approved call that is cut off is never re-run, and the chat is told that it may or may not have run.

An analysis can be opened as a new chat, built from its stored result with no model call. For findings from tracked answers, the opening message states the number of answers, the engines and the period. Opening the AI Agent from the navigation offers the newest finished analysis unless a chat was used after it finished, and creates no chat until the person chooses. An offer on every visit would stand between the person and their latest chat. Text from quoted sites is escaped so it cannot add links.

Letting the model decide that the person had confirmed was rejected because the server cannot enforce it. A separate agent or chat table would duplicate the existing one.

Known limits: lookups that cost little each run without approval, and so do some writes, such as project context and saved keywords. Reports, article writing, content topics and plan, and impact are not available in the chat.

## Content topics

Topics group keywords into things worth writing about. The inputs are Search Console queries, saved keywords, Prompt Research keywords, competitor keywords and collected fan-out queries. Keyword data, difficulty and intent come from the keyword metrics cache the app already has, and Search Console values are stored on the topic's keywords. Both are shown with their own date and are never added together. A model only groups keywords. It never supplies volume, difficulty or position, and every number is shown from stored data or as "no data".

A build is a background job with an estimate shown first, as described under paid runs. It collects Search Console queries and pages, adds stored keywords, buys keyword data for competitors and for keywords with no current metrics, sets aside keywords that should not become topics, groups, scores and saves. Keyword data younger than 30 days is not bought again, and a keyword the provider omitted is recorded so it is not bought again. A build is not resumed. A new build is the resume, because saved data is reused. Partial builds are kept and say why they ended: cost limit, credits, a data source failed or the grouping model failed. A job that dies is taken over the next time the topics are read or a build is started. One that only stops making progress is taken over 3 hours after it was created, because a large build with every step at its time limit takes about 2 hours.

Keywords that should not become topics are set aside with a reason the person can see and recover: competitor brand, own brand, off the offer, or set aside by the person. Grouping without a model key uses a simple rule on word stems, intent and the page that already ranks, and is labelled Simple grouping. With a key, batches of keywords go to a model together with the existing topic names, and invalid output falls back to the rule. A custom model base URL forces Simple grouping. Both modes can give different topics. The mode is stored and shown.

Each topic gets a recommendation by rule: skip when the best own page already ranks at position 3 or better with no competing pages, optimize when an own page has impressions, new page when there is none. Several own pages with impressions for the same query count as competing. The score combines demand, difficulty, competitor gap, fit to the offer and AI visibility, adjusted by confidence, with neutral values for missing data. Demand is the larger of normalized volume and normalized impressions rather than their sum.

A person's decisions win over any rebuild. Pinned, rejected, accepted, merged and edited topics, and keywords a person placed, are left alone. A build may add new keywords to decided topics. It regroups only keywords the rules placed in undecided topics, so a keyword the model already placed is never moved by a later build and is not paid for again. A person can still move it.

A second metrics cache would give two places to decide freshness. Clustering by SERP overlap needs a paid SERP per keyword. Embeddings add a dependency and a cost for little gain over the rules.

Known limits: the model bound per grouping call is an enforced upper limit, not a measured one. On hosted installs a build is refused only when the balance is already used up, and it stops when credits run out, rather than being refused when the balance is below the estimate. Competitor keywords and volumes need the keyword data provider, and competitor keywords need a supported market.

## Plan and calendar

Accepting a topic creates a plan item and exactly one action, Content or Optimize. If an action for the same work exists, it is linked and keeps its status, except that a Proposed action becomes Open. The action of a topic merged into this one counts too, when there is exactly one. Accept is refused if that page's action already belongs to another topic, and the person merges the topics instead. Accepted topics merge only into other accepted topics. When two topics that both have an action are merged, the caller says which action to keep. The source topic stays stored as merged into the target, so its history is kept and later builds do not bring it back.

The calendar has a monthly capacity. Items a person placed and items whose article was started stay where they are. The rest are ordered by score and put in the first month from the current one with a free slot, with dates spread evenly through the month. This runs on accept, un-accept, merge and capacity change, and after a topic build or a Search Console refresh. The fill is a pure function of the plan, which keeps it simple to reason about.

Plan status is not stored. It is derived from the action and the article: Planned, Writing, Ready, Published or Dropped. Publishing completes the action, and taking the article back to draft reopens it. Dismissing the action drops the item and frees its slot. Un-accepting removes the date and author but keeps the action and any started article, and accepting again links the same action. Storing the status on the plan item would drift from the article it describes.

Write creates the article without a model call and opens the wizard at the brief, filled from the topic. The brief lists keywords with their data, intent, related prompts, question keywords and knowledge excerpts, and names every empty part so a gap is visible. Its headings and notes are in English, like the rest of the interface, while its content stays in the market language. An article started through the agent's article tool is not owned by the topic's action.

The Overview tab of the Content page reports impressions across published articles, the plan results, and the best pages by impressions, from Search Console. It reads up to 25,000 pages, so small pages can be missing on very large sites. When there is no connection or no data, it says no data and does not show zero.

## Fan-out queries

The answer collection can return the follow-up searches a model ran while answering. These are stored with the answer they came from and listed in the app, under the existing collection settings. No setting was changed to get them, so only engines that return them under the current request have any. Coverage is shown per engine as the number of answers that have queries. An engine with answers but no queries shows as not collected, and Google AI Overviews and AI Mode show that they do not provide queries. A single answer, in the app and over MCP, shows its own queries or one of these two states.

They live in a child table of the answers rather than a JSON column, so they can be searched and joined to prompt, engine and date. A person can add one to the content plan. It becomes a keyword on a topic, joined to a matching one or opening a new one, and adding it twice has no further effect.

The field has not yet been confirmed against a real answer, so fan-out queries are not announced in public documentation. Forcing web search could return more queries but might also shift mention and citation rates. A comparison was designed and then dropped, so the collection settings stay as they are. Turning the setting on and watching the trend lost because it would break comparability with earlier history.

## Not shipped yet

Two parts of the original design have not shipped: a schedule for the growth analysis, and analysis text written by a model. Until a bound for one model call is set, every analysis uses text from fixed rules.
