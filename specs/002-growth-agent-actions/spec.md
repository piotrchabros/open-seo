# Feature Specification: Growth Agent, Actions and Content Plan

**Feature Branch**: `002-growth-agent-actions`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "Add one action queue (Actions) that collects every finding the product already produces, a growth analysis with a chat assistant that answers 'what should I do next?' with ranked and evidenced proposals, a content plan whose topics are chosen from real search demand, a view of the queries AI engines run behind an answer (fan-out queries), and a before and after view that shows what changed after an action was completed. Include a basic classification of cited listicles and directories so that outreach can be proposed. Actions must work without an AI model."

## Context

OpenSEO already ships the monitoring data this feature builds on: tracked prompts and their answers, citations, Search Console and Google Analytics data, rank tracking, IndexNow submission, the technical site audit, a content studio with a library, and a chat assistant that is currently hidden in beta. It also keeps three separate lists of findings: content recommendations, schema recommendations and audit issues.

What is missing is one place to work through all of this. There is no single queue of things to do, no ranked answer to "what should I do next?", no way to choose article topics by real search demand, and no before and after view that shows whether an action moved the numbers. This specification adds those four things and reuses everything that exists. It does not replace the existing lists: they remain the source of truth for their findings, and an action refers to them.

The product is built under OpenSEO's own name, design system and wording. The reference material is a guide to capabilities, not a look to copy.

## Clarifications

### Session 2026-12-03

- Q: Which parts are covered? → A: Actions, the growth analysis and chat, the content plan, fan-out queries and impact, plus a basic classification of cited listicles and directories (FR-217 to FR-219).
- Q: What comes first? → A: Actions, and they must work without an AI model (FR-002).
- Q: Does the chat return to the main navigation? → A: Yes, under the name "AI Agent", once task T560 of specification 001 is fixed (FR-115).
- Q: Is Bing Webmaster Tools part of this version? → A: No. Search Console comes first (see Out of Scope).
- Q: Are the 14 spec changes proposed during planning approved? → A: Yes, all of them. They change the action lifecycle and the return of actions (FR-107, FR-210 to FR-212), the signals and the project goal (FR-110, FR-111), cited source classes (FR-217), starting values (FR-220), adding a fan-out query (FR-404), the cost cap (FR-102, SC-009) and the time at which the availability of fan-out queries is confirmed (Assumptions).
- Q: Must the AI Agent ask before it starts paid jobs that the chat can already start? → A: Yes, and also before it marks schema markup as deployed. Small metered lookups stay as they are (FR-205).
- Q: Do the existing MCP tools get a confirmation step? → A: No, they stay as they are. The new paid tools, and the new tool that runs a step of an action, do (FR-205).
- Q: What happens to the beta notice and the old name of the chat? → A: The visible name is "AI Agent" everywhere, the beta notice is dropped and the existing address keeps working (FR-115).
- Q: Is the paid fan-out comparison approved? → A: Yes, as a spend of about 1.20 USD at provider price. It has not been run (FR-405).
- Q: Will the paid fan-out comparison still run? → A: No. The user dropped it on 2026-12-03, before any call. Fan-out queries are stored under the current request settings, and collection settings stay unchanged (FR-405). The question may be revisited once real answers show how many queries are returned; any new run needs a new approval.
- Q: Is a re-check needed for every Technical and Schema action? → A: No. The exceptions listed in FR-216 are accepted.
- Q: Must briefs and the outreach template be fully in the market language? → A: No. Brief headings are in English, and the outreach template exists in Polish and English only (edge case on non-English markets, Assumptions).
- Q: Must the AI Agent offer an analysis every time it is opened? → A: No. It offers the newest finished analysis only while no chat is newer (FR-115, User Story 5, scenario 2).
- Q: What is the default cost cap? → A: Still open. It is set after measuring 2 or 3 projects and before schedules ship (FR-102).

## User Scenarios & Testing *(mandatory)*

The priority given to each story is its delivery tier, not a judgement of how much it matters. Priority P1 means it ships first: Actions come first, then the analysis. The source document treats Actions, the agent, the plan and fan-out queries as all essential, and every story can be released on its own. Stories 1 to 3 belong to stage 1, stories 4 and 5 to stage 2, stories 6 to 8 to stage 3, and stories 9 and 10 to stage 4.

### User Story 1 - One action queue from existing findings (Priority: P1, stage 1)

A marketer opens Actions and finds every open finding from content recommendations, schema recommendations and audit issues in one place, grouped by theme, each with a reason and its evidence. The Review view holds proposals that have not been looked at yet, the Tasks view holds what the user decided to do, and the Issues view lists current technical problems. None of this needs an AI model.

**Why this priority**: It turns three separate lists into one working queue using only data that already exists, so it delivers value on day one and is the base for every later story.

**Independent Test**: Take a project that has content recommendations, a schema recommendation and a site audit, and no AI model key. Confirm that every finding appears exactly once in Actions, and that the user can keep, assign and complete actions and export them.

**Acceptance Scenarios**:

1. **Given** open findings in all three sources, **When** the user opens Review, **Then** each finding appears in exactly one action, grouped by theme, with a reason and its evidence.
2. **Given** a group of proposals, **When** the user keeps or dismisses one item or the whole group, **Then** kept items move to Tasks as open and dismissed items leave Review, and the result reports how many actions changed.
3. **Given** an action that came from a content recommendation, **When** it is dismissed or marked done in either place, **Then** the other place shows the same outcome on its next load. In Actions, a proposal is kept before it can be marked done.
4. **Given** 200 pages that share the same audit issue, **When** the queue is built, **Then** there is one action listing 200 affected pages, not 200 actions.
5. **Given** a kept task, **When** the user edits it, assigns an organization member, sets a due date, filters the list and exports it, **Then** the list and the CSV file match, and the edits are still there after the next import of findings.
6. **Given** an external agent connected over MCP, **When** it lists actions and changes a status, **Then** the app shows the change and who made it.
7. **Given** a project with no findings, **When** the user opens Actions, **Then** an empty state names the checks the user can run, instead of showing a bare zero result.
8. **Given** an action the user created themselves, **When** it is saved, **Then** it appears in Tasks as open and is marked as user-created.

---

### User Story 2 - Carry out an action from the task (Priority: P1, stage 1)

A user opens a task and is taken to the right next step, already prefilled, instead of having to work out where to go. Each type of action opens a different step. Outreach has its own story (story 3).

**Why this priority**: A queue that only lists work is not enough. The value is in shortening the path from a finding to the fix.

**Independent Test**: Create one action of each type and confirm that each opens the correct next step with its context prefilled.

**Acceptance Scenarios**:

1. **Given** a Content action, **When** the user starts it, **Then** the article wizard opens with the topic and the brief context prefilled.
2. **Given** an Optimize action, **When** the user starts it, **Then** the optimization of the existing page opens with that page's URL.
3. **Given** a Technical action, **When** the user starts it, **Then** it shows the affected URLs, the instruction and a re-check, and a re-check that no longer finds the problem marks the action done. If the re-check fails, the status stays unchanged and the reason is shown.
4. **Given** a Schema action, **When** the user starts it, **Then** the schema generator opens for that type and page. Marking the action done shows "deployed, awaiting re-check" and starts no check by itself.
5. **Given** an Indexing action, **When** the user starts it, **Then** URLs are submitted only after the user confirms, and the confirmation names the URL or URLs.
6. **Given** a Facts action, **When** the user starts it, **Then** it shows the wrong statement, an answer and the sources to correct. For an action from a brand analysis, the answer is the one that contains the statement. For any other, it is the closest stored answer, labelled as such.
7. **Given** an action of type Other, **When** the user opens it, **Then** it shows its reason, evidence and steps and can be moved through its statuses, with no purchase step.
8. **Given** a project without an AI model key, **When** the user opens a step that needs generation, **Then** the step explains what is missing, and every other part of the task keeps working.

---

### User Story 3 - Outreach for cited listicles and directories (Priority: P1, stage 1)

When AI answers keep citing a "best of" list or a directory that names a competitor and leaves the brand out, the user gets an Outreach action that says which page to approach and why, with steps to follow. The system never contacts anyone.

**Why this priority**: Being listed on pages that AI engines already cite is one of the most direct ways to change what they say, and the data to find those pages is already collected.

**Independent Test**: Use a project with one cited listicle that names a competitor and not the brand. Confirm that exactly one Outreach action appears with steps, and that nothing is sent.

**Acceptance Scenarios**:

1. **Given** cited sources, **When** they are classified, **Then** each is labelled listicle, directory or other/unknown (one label for two recorded values, FR-217), and the user can correct it.
2. **Given** a checked listicle or directory that names a tracked competitor and omits the brand, **When** proposals are built, **Then** an Outreach proposal appears with the page and the citing answers as evidence.
3. **Given** a cited page that cannot be read, **When** it is evaluated, **Then** it is shown as "could not be checked" and never as "brand missing".
4. **Given** a project with an AI model key, **When** the user opens an Outreach action, **Then** they get an editable draft and steps. Given a project without one, **Then** they get the steps and a fill-in template.
5. **Given** a cited page that already names the brand, **When** proposals are built, **Then** no action is created for it.

---

### User Story 4 - Find the next best actions (Priority: P1, stage 2)

A user starts a growth analysis for a project. It looks at tracked prompts, Search Console, the audit and the other data that exists, and returns a short summary, up to three top steps and a ranked list of proposals, each with a reason and evidence. The analysis only proposes. It never changes anything on its own.

**Why this priority**: This is the direct answer to "what should I do next?", and it builds on the queue from story 1.

**Independent Test**: Run a manual analysis on a project with tracked prompts and Search Console. Confirm that it returns a summary, up to three top steps and ranked, evidenced proposals, and that running it again does not duplicate them.

**Acceptance Scenarios**:

1. **Given** a user about to start an analysis, **When** the start screen opens, **Then** it shows the estimated cost, the data that will be used and any missing integrations, and nothing paid starts before the user confirms.
2. **Given** a running analysis, **When** the user leaves and comes back, **Then** the progress or the result is there, and past analyses show their date, status, cost and data used.
3. **Given** a finished analysis, **When** the user opens it, **Then** it shows at most 10 new proposals and up to three top steps, each with a reason and evidence.
4. **Given** a project without Search Console, **When** the analysis runs, **Then** it completes and says what was missing and what connecting Search Console would add.
5. **Given** an analysis that is already running for the project, **When** the user starts another, **Then** the second start is refused and points to the running one.
6. **Given** an interrupted analysis, **When** the user returns, **Then** they can resume or restart it, and data already collected is not paid for again.
7. **Given** an action the user dismissed and data that has not changed, **When** the analysis runs again, **Then** the action does not return. Given its opportunity risen by at least one level, or its problem resolved and then reappeared (FR-107), **Then** it returns with the reason shown.
8. **Given** a web page or an AI answer that contains instructions, **When** the analysis reads it, **Then** no action is executed and no setting is changed.
9. **Given** a project without an AI model key, **When** the analysis runs, **Then** it returns ranked proposals with standard, rule-based text.
10. **Given** the same data, **When** the analysis runs twice, **Then** the ranking is the same both times.

---

### User Story 5 - Discuss findings with the AI Agent (Priority: P2, stage 2)

After an analysis, the user opens the AI Agent from the main navigation, asks about a finding in their own language, and adds an action to the queue after confirming it.

**Why this priority**: The chat makes the analysis easier to explore, but the analysis and the queue already deliver the core value without it.

**Independent Test**: Open the AI Agent from navigation after an analysis, ask about a finding, and add an action after confirming, either in the chat or, where the chat cannot ask for confirmation, in the app through the prefilled link it gives (FR-116).

**Acceptance Scenarios**:

1. **Given** task T560 of specification 001 is fixed, **When** the user looks at the main navigation, **Then** "AI Agent" is there.
2. **Given** a finished analysis, **When** the user opens the AI Agent, **Then** a conversation starts with the findings, a table and links to the data. From the navigation it is offered only while no chat is newer (FR-115).
3. **Given** a project with data, **When** the conversation opens, **Then** the suggested questions refer to the project's current data.
4. **Given** the agent proposes an action, **When** the user has not confirmed, **Then** nothing is added, and it is added only after confirmation. Where the chat cannot ask for confirmation, it gives a link to the app with the action prefilled, and the user confirms it there.
5. **Given** the user writes in Polish, **When** the agent replies, **Then** the reply is in Polish.
6. **Given** a claim drawn from tracked answers, **When** the agent states it, **Then** it states the sample size, the engines and the period.
7. **Given** an invalid or missing AI model key, **When** the user opens the AI Agent, **Then** the cause is clear and so is how to fix it, and Actions keep working.
8. **Given** the user asks the AI Agent for something that starts a paid job, **When** the user has not approved it, **Then** the job does not start, and the request for approval names the cost or the effect. The same applies to marking schema markup as deployed. Where the chat cannot ask for approval, it starts neither and links to the place in the app that names the cost or the effect and asks.

---

### User Story 6 - Topics from real search demand (Priority: P2, stage 3)

A user builds a list of article topics from real search demand rather than guesses. Keywords from Search Console, search volume data and competitor keywords are combined, grouped by intent and judged against what the site already has. Every value shows where it comes from and when it was collected.

**Why this priority**: It replaces guesswork about what to write, and it is the base for the plan in story 7.

**Independent Test**: Build topics for a project with and without Search Console. Confirm that every value shows its source and date.

**Acceptance Scenarios**:

1. **Given** a user who starts building topics, **When** the build begins, **Then** the cost is shown first, keywords are deduplicated, off-offer keywords are set aside and can be recovered, and each topic corresponds to one intended page.
2. **Given** a built topic, **When** the user opens it, **Then** it is marked new page, optimize or skip, with a reason and any matched page, and its score is shown with the factors behind it.
3. **Given** several own pages that compete for one query, **When** the topic is shown, **Then** the cannibalization is shown with those pages.
4. **Given** a project without Search Console, **When** topics are built, **Then** they are built from search volume and competitor keywords, and the page says that the project's own data is missing.
5. **Given** a keyword whose volume is unknown, **When** it is shown, **Then** it reads "no data" and is neither counted nor sorted as zero.
6. **Given** topics the user merged, split, rejected or pinned, **When** the page is refreshed, **Then** those decisions are still there.
7. **Given** data that is still current, **When** the user refreshes topics, **Then** that data is not bought again and the cost estimate reflects it.
8. **Given** a project without an AI model key, **When** topics are built, **Then** topics still appear, with simpler grouping, labelled as such.

---

### User Story 7 - Plan and hand over topics (Priority: P2, stage 3)

A user sets how many articles they can produce per month, accepts topics, and sees them placed on a calendar. Accepting a topic creates the matching action, and writing it opens the existing article wizard with the brief already filled in.

**Why this priority**: It connects topics to real production capacity and to the content studio, so topics lead to published articles.

**Independent Test**: Set the monthly capacity to 4 and accept 6 topics. Confirm that 4 land in the first month and 2 in the next, and open one in the wizard.

**Acceptance Scenarios**:

1. **Given** a monthly capacity, **When** topics are accepted, **Then** the capacity is respected, items are ordered by score, and dates the user pinned are kept.
2. **Given** an accepted topic, **When** it is accepted, **Then** exactly one action is created: Content for a new page, or Optimize for an existing page.
3. **Given** a topic, **When** the user opens its details, **Then** they see all its keywords, the competing pages, the related prompts and the brief.
4. **Given** a topic, **When** the user chooses to write it, **Then** the existing wizard opens with the brief.
5. **Given** an article published through the library, **When** the user looks at the topic and the action, **Then** both show that it is published.
6. **Given** the overview, **When** it loads, **Then** it shows impressions, plan results and the best pages, and without Search Console it explains the gap.
7. **Given** topics and the plan, **When** they are read over MCP or exported as CSV, **Then** both show the same values.
8. **Given** a plan item the user moved to another date, **When** the plan is refreshed, **Then** the item stays where the user put it.
9. **Given** a topic whose brief has no knowledge base material, **When** the brief is shown, **Then** that part is named as missing.

---

### User Story 8 - Fan-out queries (Priority: P2, stage 3)

AI engines often run several searches behind a single answer. When the engine returns them, the product stores those queries with the answer, lists them, and lets the user add one to the content plan.

**Why this priority**: These queries show what AI engines actually look for, which makes them a strong source of topics. The content plan works without them, so this does not block story 7.

**Independent Test**: Use a run that contains one answer with queries and one without. Confirm that the first stores its queries, the second reads "not collected", and that a query can be added to the plan.

**Acceptance Scenarios**:

1. **Given** an answer that returned queries, **When** the run is stored, **Then** the queries are stored with the answer.
2. **Given** an answer where the field is absent, **When** it is shown, **Then** it reads "not collected" and never "0 queries", coverage is shown as X of Y answers, and an engine that provides no queries is labelled as such.
3. **Given** the fan-out page, **When** it loads, **Then** it shows the query, the prompt, the engine, the number of answers and the date, and search and export work.
4. **Given** a fan-out query, **When** the user adds it to the content plan, **Then** it is added once as a topic, or to a matching topic, with its source recorded as "fan-out". It reaches the calendar only when the topic is accepted.
5. **Given** that comparability has not been proven, **When** collection settings are considered, **Then** the settings of tracked answer collection stay unchanged.

---

### User Story 9 - Impact after an action (Priority: P3, stage 4)

When an action is done, the product records the starting values of the prompts, pages and keywords linked to it. Later it compares them at 2, 4 and 8 weeks and shows the change after the action.

**Why this priority**: It closes the loop and shows which actions were worth doing, but it needs finished actions and time to pass first. Recording the baseline starts in stage 1 so that no completed action is left without one.

**Independent Test**: Complete an action with a linked prompt and page. Check the recorded baseline and the comparisons at 2, 4 and 8 weeks.

**Acceptance Scenarios**:

1. **Given** an action that is marked done, **When** the status changes, **Then** the starting values and the date are recorded. Search Console values are marked as provisional for 3 days and are then final. This applies from stage 1.
2. **Given** a checkpoint that has been reached, **When** the user opens the action, **Then** it shows before, after and the change for each metric, worded as "change after the action".
3. **Given** too little data, **When** a comparison is requested, **Then** it shows "not enough data" with the reason.
4. **Given** an action that is reopened and done again, **When** it is completed the second time, **Then** a new baseline is recorded and the earlier one stays in history.
5. **Given** a reached checkpoint for which no data was collected, **When** the comparison is made, **Then** no paid collection starts and the comparison says "not enough data".
6. **Given** a linked prompt or page that is deleted, **When** the user opens the action, **Then** the action and its recorded results remain.

---

### User Story 10 - Scheduled analysis and external agents (Priority: P3, stage 4)

A user turns on a weekly or monthly analysis and sees its results in the app. An external agent can run the analysis and work through the results over MCP alone.

**Why this priority**: Both build on a manual analysis that already works, and neither is needed to get the first value.

**Independent Test**: Enable the weekly schedule, let one run come due, then work the result over MCP only.

**Acceptance Scenarios**:

1. **Given** a project, **When** the user opens the schedule, **Then** it is off by default, offers weekly or monthly, and shows the estimated cost per run.
2. **Given** a due run that would exceed the cap or the balance, **When** it comes due, **Then** it is skipped and the reason is visible in the app.
3. **Given** a due run while another analysis is active, **When** it comes due, **Then** it is skipped and not queued twice.
4. **Given** new results from a scheduled run, **When** the user opens the app, **Then** an in-app indicator shows them, and no email is sent.
5. **Given** an external agent, **When** it works over MCP, **Then** it can run an analysis, list, get, create and change the status of actions, and any paid or external step it starts with the tools this feature adds needs explicit confirmation.

---

### Edge Cases

- What happens in a new project with no data? Setup actions are offered, and the missing sample is stated.
- What happens when an audit finds thousands of problems? They are grouped by type with a page list (FR-214).
- What happens when the same page is flagged by an audit, by schema and by the analysis? The same problem on the same target produces one action only. Different problems on the same page stay separate actions.
- What happens when two users change one action at the same time? The latest status is shown, both changes stay in the history, and a paid step does not run twice.
- What happens when an assignee leaves the organization? The action becomes unassigned and stays in the queue.
- What happens when an audit or recommendation is deleted while its action is open? The action stays and its evidence is labelled as removed.
- What happens when an integration is disconnected or fails during an analysis? The result is partial and labelled as partial.
- What happens when credits run out during an analysis? It stops, keeps the results it has and can be resumed.
- What happens when a listicle changes after it was checked? The check date is shown and a re-check is possible.
- What happens when the brand name is a common word? The existing brand matching rules apply.
- What happens when topics are merged or split while one has an accepted action or a published article? The existing links are kept, and the user chooses the target if it is unclear.
- What happens in a non-English market? Drafts and briefs are written in the project's market language. Accepted exceptions: the headings of a brief are in English, and the outreach template exists in Polish and English only, so every other market gets the English one.
- What happens with page URL variants or redirects? They are treated as one target when they lead to the same page.
- What happens when a page is changed for other reasons during measurement? The wording limit in FR-502 applies, so the result is never presented as proven cause.
- What happens when a source stops reporting a finding that was not solved? A proposal leaves Review as "no longer applies". A kept action stays and is labelled as no longer reported.
- What happens when a solved problem comes back after its action was done or measured? The action returns to open with the reason, and its earlier results stay in history.

## Requirements *(mandatory)*

### Functional Requirements

**Shared**

- **FR-001**: Every capability in this feature MUST be scoped to a project and to the organization that owns it, using the same access rules as existing project features. Only current members of the organization MUST be selectable as assignees.
- **FR-002**: The feature MUST work both hosted and self-hosted. Without an AI model key, the queue, statuses, assignment, scoring, rule-based proposals, the topic list, the plan and impact MUST still work. Model-written text, model grouping and the chat MUST show what is missing instead of failing silently.
- **FR-003**: Every paid step MUST check the allowance or balance first, and MUST stop with a clear message when it is exhausted.
- **FR-004**: Lists of actions, issues, topics, plan items, fan-out queries and impact results MUST support search, filtering, sorting by key columns and CSV export. The CSV MUST contain all filtered rows, not only the rows currently loaded.
- **FR-005**: Missing, estimated and measured values MUST be visibly different from each other. A missing value MUST NOT be shown as 0.
- **FR-006**: Existing data MUST be reused before anything paid is fetched.
- **FR-007**: Data that drives a recommendation MUST show its date or period.

**Growth analysis (stories 4, 5 and 10)**

- **FR-101**: The analysis MUST be started manually in stage 2. An optional weekly or monthly schedule, off by default, MUST be added in stage 4.
- **FR-102**: The estimated cost MUST be shown and confirmed by the user before a manual start. Each analysis MUST have a cost cap: until a default cap exists, the cap is the estimate the user confirmed; once a default cap exists, it is the lower of that estimate and the default cap. On reaching the cap the analysis MUST stop buying data and model text, keep its partial results and label them as partial. A model call MUST NOT start unless the cost so far plus a measured upper bound for one call stays within the cap. If a call still costs more than that bound, no further paid call MUST start in that run. Until the bound has been measured, analyses MUST run without model text and cost nothing. A scheduled run MUST NOT cost more than the cap that was accepted when the schedule was enabled. If the default cap is lower, the default cap applies.
- **FR-103**: Only one analysis MUST be active per project. An interrupted analysis MUST be resumable or restartable, and MUST stop counting as active, so that a new run can start. Resuming MUST NOT pay again for data already collected.
- **FR-104**: Every proposal MUST have a reason and at least one working link to project data or a named source. Candidates without evidence MUST NOT be shown.
- **FR-105**: A missing integration MUST NOT block the analysis. The result MUST list each missing source and what it would add.
- **FR-106**: Web pages and AI answers MUST be treated as data, not as instructions. An analysis MUST only create proposals, and MUST NOT submit, send, publish, delete or change settings.
- **FR-107**: A dismissed action MUST return only if its opportunity rises by at least one level, or if its problem was resolved and then appeared again. It returns to Review as a proposal. A done or measured action whose problem was resolved and then appeared again MUST return to open. The reason MUST be shown in both cases. This MUST also cover the same finding arriving from another source.
- **FR-110**: The analysis MUST consider these signals: a competitor present while the brand is absent in tracked prompts; pages at positions 4 to 20 together with their analytics results; frequently cited pages that omit the brand; audit, AI-readiness, schema and indexing issues; drops in positions, clicks, visibility or citations; wrong brand facts in AI answers; pages with errors met by AI bots; and content plan topics once they are available. Wrong brand facts come from the results of an earlier brand analysis. If there is none, the analysis MUST list brand analysis as missing data and MUST NOT start one. Each signal that is present in the data MUST be able to produce a candidate.
- **FR-111**: Ranking MUST be rule-based and repeatable, and MUST NOT be decided by a language model. A candidate's rank MUST rise with demand, gap, business value and data confidence, and fall with effort. Business value comes from prompt priority, Google Analytics conversions and the project goal where available. The pages the project has marked as key pages stand for the project goal. The same data MUST give the same order.
- **FR-112**: Opportunity MUST be High, Medium or Low, and effort MUST be Small, Medium or Large. The user MUST be able to see the factors behind the ranking. A missing factor MUST use a neutral value and lower confidence, and MUST NOT reduce the score to zero. Small samples MUST be labelled.
- **FR-113**: An analysis MUST produce at most 10 new proposals by default and up to three top steps. If fewer qualify, fewer MUST be shown.
- **FR-114**: The analysis MUST run in the background with a visible status. Past analyses MUST keep their date, status, cost, data used and result.
- **FR-115**: "AI Agent" MUST appear in the main navigation once task T560 of specification 001 is fixed. After an analysis it MUST offer a conversation with the findings, a table and links, and suggested questions drawn from current data. Accepted exception: when opened from the navigation, it offers the newest finished analysis only while no chat is newer. "AI Agent" MUST be its visible name everywhere, it MUST NOT show a beta notice first, and existing links to the chat MUST keep working.
- **FR-116**: The agent MUST add an action only after the user confirms. Where the chat cannot ask for confirmation, it MUST NOT add the action itself and MUST give a link to the app with the action prefilled, where the user confirms it. It MUST reply in the language of the user's message. It MUST state the sample size, the engines and the period of any claim drawn from tracked answers, and MUST NOT generalize to all AI models.

**Actions (stories 1 to 3)**

- **FR-201**: Every action MUST have a title, type, theme, reason, evidence, steps, opportunity, effort and status. The types are Content, Optimize, Outreach, Technical, Schema, Indexing, Facts and Other. For actions the user creates, evidence MAY be empty, and the user MUST set opportunity and effort.
- **FR-202**: The user MUST be able to keep or dismiss one proposal, one group or everything shown. The result MUST report how many actions changed.
- **FR-203**: Users MUST be able to create and edit an action, assign it to an organization member and set a due date. User edits MUST survive later imports and analyses.
- **FR-204**: Content recommendations, schema recommendations and audit issues MUST feed the queue without duplicates. The same problem on the same target MUST appear once, even when it arrives from several sources. Status changes MUST be visible in both places, following FR-210.
- **FR-205**: In the app and in chat, a step that starts paid work or is externally visible MUST need explicit confirmation that names the cost or the effect. In chat this includes the paid jobs the chat could already start, and marking schema markup as deployed. Small metered lookups, and the chat's own replies, MAY run without it. A small metered lookup is a paid request in chat that only returns information for the conversation: it leaves no job, schedule or other change in the project or outside it. Every other paid function of the chat MUST need confirmation. Over MCP, every paid or externally visible step of the tools this feature adds MUST need the same confirmation, and MCP tools that existed before this feature keep their behavior. A bulk keep MUST NOT count as confirmation.
- **FR-206**: MCP MUST offer these capabilities, with the same access and billing rules as the app. In stage 1: list, details, create and status change. In stage 2: run an analysis and read its result. In stage 3: the content plan. In stage 4: impact and schedule.
- **FR-207**: Deleting a prompt, page, audit or recommendation MUST NOT remove completed actions, their evidence summary or their results. A removed link MUST be labelled as removed.
- **FR-210**: Status MUST correspond between actions and their sources as follows. Proposed, open and in progress MUST leave the source unresolved. Dismissed and done MUST be passed to the source, and reopening MUST reopen it. The existing list of content recommendations MUST offer dismiss and mark done. For a schema recommendation, done MUST mean "deployed, awaiting re-check" until a re-check confirms it. Marking it done MUST NOT start the re-check, which is a separate step the user confirms. An audit issue has no user status of its own today, so Issues MUST show the action's status, and the next audit MUST confirm it or show "still detected".
- **FR-211**: The lifecycle MUST be: proposed, then open, then in progress, then done, then measured. An open action MAY move directly to done, and an action in progress MAY move back to open. A proposed action MAY become done only when a person marks it done at its source. A proposed, open or in progress action MAY become dismissed. A proposal MAY become "no longer applies" (FR-212), and returns to proposed if its problem appears again. A user MAY reopen a done, measured or dismissed action, and it returns to open. The system MAY return a dismissed, done or measured action only as FR-107 describes. Every change MUST record who or what made it, and when. A change that skips a stage is recorded as one entry.
- **FR-212**: When a problem is resolved at its source, a kept action MUST move to done and be marked as resolved automatically. For a Content action, resolved MUST mean that the article is published. A source that stops reporting a finding without it being solved MUST NOT complete a kept action. An unreviewed proposal whose finding is resolved or no longer reported MUST leave Review as "no longer applies", which is a status of its own and MUST NOT count as a dismissal.
- **FR-213**: Existing recommendations MUST map to action types as follows: write and publish to Content; optimize to Optimize; index to Indexing; schema to Schema; audit issue to Technical; sponsor to Other, with no purchase step.
- **FR-214**: Issues MUST show current technical problems from the existing audits, with type, affected pages, audit date and linked action. Problems of the same type MUST form one action with a list of pages.
- **FR-215**: Each action type MUST open its own next step: Content opens the article wizard, Optimize opens optimization of the existing page, Technical shows the affected URLs with an instruction and a re-check, Schema opens the generator, Indexing submits after confirmation, and Facts shows the wrong statement, an answer and the sources to correct. For a Facts action from a brand analysis, the answer MUST be the one that contains the statement. For any other, it MUST be the closest stored answer, labelled as such, or a note that none is linked. Other has no next step beyond its steps and status.
- **FR-216**: Technical and Schema actions MUST offer a re-check. A failed re-check MUST leave the status unchanged and show why it failed. Accepted exceptions without a re-check: the AI-readiness `crawl` check, errors met by AI bots, actions with more than 50 pages, Schema actions with several pages, and actions a person created.
- **FR-217**: Cited sources MUST be classified as listicle, directory or other/unknown without using a language model. User corrections MUST persist. Pages that cannot be classified with confidence MUST be recorded as unknown. Other and unknown are separate recorded values shown under one label.
- **FR-218**: Outreach MUST be proposed only for a cited listicle or directory that has been checked, names a tracked competitor and omits the brand. The check date MUST be shown.
- **FR-219**: An Outreach action MUST give steps and an editable draft. The system MUST NOT send the draft.
- **FR-220**: When an action is done, the starting values of its linked prompts, pages and keywords MUST be recorded, from the first release of Actions onward. Search Console values MAY be provisional for the first 3 days, MUST be marked as such, and are then final.
- **FR-221**: Review MUST show imported proposals ordered by opportunity within themes. The limit in FR-113 MUST apply to analysis proposals and MUST NOT apply to imported findings.

**Content plan (stories 6 and 7)**

- **FR-301**: Every topic MUST show its demand sources and their dates. Estimated volume MUST be distinguishable from Search Console data, and the two MUST NOT be added together.
- **FR-302**: A language model MUST NOT supply volume, difficulty or position. Missing values MUST show as "no data" and be excluded from sums, and the number of keywords without data MUST be shown.
- **FR-303**: Volumes MUST use the project's country and language, and these MUST be shown on the page.
- **FR-304**: Users MUST be able to merge, split, reject and pin topics. A refresh MUST keep these decisions. New keywords MAY join a topic but MUST NOT undo a decision.
- **FR-305**: An accepted topic MUST create exactly one Content or Optimize action, linked both ways. If an action for the same target already exists, it MUST be linked instead of a new one being created.
- **FR-306**: A brief MUST contain the topic's keywords, intent, related questions and knowledge base material. An empty part MUST be named as missing.
- **FR-307**: A refresh MUST show its cost first and MUST NOT buy data that is still current. As a starting default, volume and competitor keyword data count as current for 30 days. Dates MUST be visible.
- **FR-308**: Topics and the plan MUST be available over MCP and as CSV, with the same values, sources and dates.
- **FR-310**: Topics MUST be built from these sources: Search Console queries, search volume and difficulty, competitor keywords, and fan-out queries when they have been collected. Building MUST work with any one of them.
- **FR-311**: Building topics MUST deduplicate keywords, set aside off-offer keywords with the reason so that they can be recovered, and group keywords by shared intent so that there is one topic per intended page and each keyword belongs to exactly one topic.
- **FR-312**: Each topic MUST be recommended as new page, optimize or skip, with a reason. Cannibalization MUST be shown when two or more of the project's own pages receive impressions for the same query in the selected period. The period is the last 90 days of Search Console data by default, and the user can change it on the Topics view.
- **FR-313**: A topic's score MUST be rule-based and explained, from demand, difficulty, competitor gap, fit to the offer and AI visibility. Missing factors MUST follow FR-112.
- **FR-314**: The calendar MUST show topic, author, due date and status, and MUST be filled according to monthly capacity. Users MUST be able to move items, and a refresh MUST NOT move items the user placed.
- **FR-315**: The content area MUST offer Overview, Topics, Plan and the existing Library, with Topics listing for each topic its main keyword, total volume, difficulty, intent, position, demand sources and recommendation, plus topic details with keywords, competing pages, related prompts, the brief and a write step. Topic, action and library status MUST agree with one another.

**Fan-out queries (story 8)**

- **FR-401**: The product MUST store the queries returned with each tracked answer, together with the prompt, the engine and the date.
- **FR-402**: Absence of queries MUST be shown as "not collected" and excluded from counts. Coverage MUST be shown as X of Y answers.
- **FR-403**: The product MUST list fan-out queries with the query, prompt, engine, number of answers and last date, and MUST support search, filtering and export.
- **FR-404**: Users MUST be able to add a query to the content plan once, and its source MUST be kept. Adding it creates a topic or joins a matching one. Only accepting the topic places it on the calendar.
- **FR-405**: Collection settings that could change answers MUST stay off until a documented comparison on the same prompts shows that mention and citation rates stay within normal run-to-run variation. If this is not proven, only queries returned under the current settings MUST be stored. The comparison is a paid run. It MUST have the user's approval of the spend and MUST stop at a fixed spending limit. Passing it does not change the settings by itself.
- **FR-406**: Engines that do not provide queries MUST be labelled as such. History MUST start when collection starts.

**Impact and schedule (stories 9 and 10)**

- **FR-501**: The product MUST compare results at 2, 4 and 8 weeks after completion against the recorded baseline, using equal-length periods wherever a metric covers a period, and MUST list them in an Impact view of all actions that have a baseline.
- **FR-502**: The wording MUST describe a change after the action. It MUST NOT claim proven cause or promise growth.
- **FR-503**: Too little data MUST give "not enough data" with the reason. An action MUST become measured once one checkpoint has a usable comparison, and later checkpoints MUST still be added.
- **FR-504**: Comparisons MUST use data that has already been collected, and MUST NOT start paid collection by themselves.
- **FR-505**: Scheduled results, skipped runs and the reasons for skipping MUST be shown in the app. No email MUST be sent.

### Key Entities *(include if feature involves data)*

Existing recommendations and audit issues remain the source of truth for their findings, and an action refers to them.

- **Action**: A unit of work with the fields in FR-201, plus an assignee, a due date and an origin (imported, proposed by an analysis, proposed by the agent, or created by the user).
- **Action evidence**: A data point or named source that supports an action, with its date and whether it has since been removed.
- **Action status change**: One entry in an action's history, with the previous and new status, who or what made the change, when, and the reason.
- **Growth analysis**: One run of the analysis, with its trigger (manual or scheduled), status, estimated and actual cost, cap, data used, missing data and top steps.
- **Cited source classification**: A cited page with its class (listicle, directory, other or unknown), whether the user set it, whether the brand and competitors are named on it, and the date it was checked.
- **Impact baseline and checkpoint**: The starting values recorded when an action is done, and the comparisons made at each later checkpoint.
- **Topic**: A content topic with its main keyword, intent, recommendation, score factors, user decisions and matched pages.
- **Topic keyword**: A keyword in a topic, with its metrics, each carrying its source and date.
- **Plan item**: A topic placed on the calendar, with author, due date and status.
- **Fan-out query**: A query an AI engine ran behind an answer, with the answer, prompt, engine and date.
- **Analysis schedule**: The weekly or monthly setting for a project, with its cap and next run.

## Success Criteria *(mandatory)*

### Measurable Outcomes

The usage targets SC-002, SC-004 and SC-006 are hypotheses to be checked on the first projects, not guarantees.

- **SC-001**: With findings already imported, a user goes from opening Actions to the first kept action in under 5 minutes.
- **SC-002**: At least 50% of reviewed proposals are kept, with proposals marked "no longer applies" excluded.
- **SC-003**: 100% of proposals made by the system have at least one piece of evidence.
- **SC-004**: At least 30% of kept actions are completed within 30 days.
- **SC-005**: 100% of topics name their demand source and its date.
- **SC-006**: At least 80% of completed actions that have a linked prompt, page or keyword with collected data have a before and after comparison within 8 weeks.
- **SC-007**: A check of a project that uses all three sources finds 0 duplicate actions for the same problem and target, including after a repeated import.
- **SC-008**: The stage 1 journey of review, keep, assign, complete and export succeeds with no AI model key and no AI model cost.
- **SC-009**: 0 paid or externally visible steps that need confirmation under FR-205 happen without it, and 0 paid steps start when their estimated upper bound would pass the cap. At most one model call in a run may cost more than its measured bound, and nothing paid follows it. An enabled schedule with an accepted cap counts as confirmation for its own analyses only.
- **SC-010**: 100% of sampled missing values are shown as missing and not as 0.
- **SC-011**: Repeating an analysis on unchanged data gives the same order and brings back 0 dismissed actions.
- **SC-012**: An external agent can find, start and complete an action without the app's screens, and the change is visible in the app on its next load.

## Assumptions

- The existing list on the Content page stays and shows the same data as Actions.
- The analysis is started manually. A weekly or monthly schedule is opt-in.
- There are no email notifications. Everything is shown in the app.
- The default cost cap is set after measuring 2 or 3 projects and before schedules ship (see FR-102).
- The AI Agent navigation entry depends on task T560 of specification 001. Actions do not depend on it.
- Delivery order: stage 1 is stories 1 to 3, stage 2 is stories 4 and 5, stage 3 is stories 6 to 8, and stage 4 is stories 9 and 10. Each story can be released on its own.
- Ranking weights are set during planning and checked on real projects.
- The limit of 10 proposals, the 30-day freshness window, the 90-day cannibalization period, positions 4 to 20 and the 2, 4 and 8 week checkpoints are starting defaults.
- Each project has one market.
- The interface is in English. Rule-based text is in English, and drafts and briefs use the market language, except for the English headings of a brief and the outreach template, which exists in Polish and English only.
- All organization members with access to a project can manage its actions.
- Existing integrations, the content studio, the knowledge base and the billing checks are reused.
- Whether fan-out queries are available depends on the answer data provider and must be confirmed with a real response before the fan-out page is announced.
- The paid fan-out comparison (FR-405) was approved and then dropped by the user on 2026-12-03, before any call. No release depends on it. Collection settings stay as they are, and fan-out queries are stored under the current settings. Any later run needs a new approval.
- The default cost cap is not set yet, so schedules cannot ship.

### Out of Scope

- Bing Webmaster Tools.
- Offer and personas as separate data.
- Full source types and the source gap filter.
- Share of voice for tracked prompts.
- Brand positioning.
- Multiple markets and cities.
- New traffic integrations and Copilot.
- CMS publishing and automatic outreach sending.
- Buying links or placements.
- Growth promises.
- UI translation.
- Email notifications.
