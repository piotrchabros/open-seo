# Contract: Server functions (app UI)

This contract lists every server function that feature 002 adds for the app UI. There are **41** functions. MCP tools are in `contracts/mcp-tools.md`. Background jobs are in `contracts/growth-jobs.md`.

## Shared rules

All functions follow the pattern used in feature 001:

`createServerFn` → `requireProjectContext` → Zod validator with `projectId` → service → repository.

- Zod schemas live in `src/types/schemas/growthActions.ts`, `growthAnalysis.ts`, `contentPlan.ts` and `fanOut.ts`.
- Functions live in `src/serverFunctions/growthActions.ts`, `growthAnalysis.ts`, `contentPlan.ts` and `fanOut.ts`. Three functions extend existing files: `setContentRecommendationStatus` in `src/serverFunctions/content.ts`, and `startAnalysisConversation` and `getAgentSuggestions` in `src/serverFunctions/sam.ts`.
- Reads use GET and mutations use POST. No read in this feature needs POST.
- **Access**: every member with access to the project may call every function. There is no role gate. Tenant scoping comes from `requireProjectContext` and a `project_id` filter in every query. Assignees are validated against current members.
- **Errors** are `AppError` codes. The common codes are `NOT_FOUND`, `VALIDATION_ERROR` and `CONFLICT`. The "Errors" column lists only the extra codes a function can return. `VALIDATION_ERROR` is listed there only where it means a risen estimate (above `maxCostUsd`).
- **Cost** is returned as `{ costUsd, costCredits }`, with `costCredits` null off hosted. A paid function has a free `estimate*` sibling or a free read that carries the estimate. The client sends `maxCostUsd` from that estimate. The server recomputes the cost and refuses to start if the current estimate is higher: it returns `VALIDATION_ERROR` when `Math.round(costUsd * 1e6) > Math.round(maxCostUsd * 1e6)`. This is the same code that `loadAiSourceMetrics`, LocalSeoService and RankTrackingService use, and it applies to the growth analysis (start and resume), the topic build and the outreach draft. `toClientError` sends only the code to the app, so on this error the client refetches the estimate and shows the sentence "The estimate changed. Review the new cost before starting." itself. MCP receives the full message. All USD values are raw provider cost. On hosted, `costCredits = creditsForProviderUsd(costUsd)` and the UI shows credits.
- Every list response is the full filtered set as plain rows, so the client exports it through `ExportMenu` and `exportRows` (FR-004). No list pages.
- A missing value is null, never 0. The client shows "no data" and exports an empty cell.
- No function in this contract makes a model call or a paid provider call unless the "Cost" column says so. Stage 1 needs no model key. Import, review, status changes, assignment, completion, re-check and export make no model calls. The only model calls in stage 1 are opt-in and started by the user: the Outreach draft (A5), after its cost is confirmed, and generation in the existing article wizard.
- The shared enums are those of `data-model.md`: `GROWTH_ACTION_TYPES`, `GROWTH_ACTION_STATUSES`, `GROWTH_ACTION_ORIGINS`, `OPPORTUNITY_LEVELS`, `EFFORT_LEVELS`, `ACTION_SOURCE_KINDS`, `ACTION_SOURCE_STATES`, `ACTION_TARGET_KINDS`, `ACTION_ACTOR_KINDS` and `ACTION_EVENT_REASONS`.
- The actor of a change made through a server function is always `user`, with the signed-in user's id.

**Status of this contract.** Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

## Actions (`src/serverFunctions/growthActions.ts`)

| PR | Function | Method | Input (beyond `projectId`) | Output | Errors | Access | Cost |
|---|---|---|---|---|---|---|---|
| A3 | `getGrowthActions` | GET | `view: review\|tasks, type?, theme?, status?, q?` | `{ actions[], counts, syncedAt }`, all filtered rows | none extra | Project member | Free. Runs `syncActions` first. No model call. |
| A3 | `getGrowthAction` | GET | `actionId` | The action with its sources, evidence, targets, events, re-check state, next step, `outreachDraftEstimate: { costUsd, costCredits } \| null` and `baseline: { doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample }] } \| null` | none extra | Project member | Free. Runs `syncActions` first. |
| A3 | `getGrowthIssues` | GET | none | `{ audits[], issues[{ issueType, severity, host, pages, auditId, auditDate, actionId, actionStatus, stillDetected }] }` | none extra | Project member | Free. Page counts come from one grouped SQL query. |
| A3 | `getGrowthIssuePages` | GET | `auditId, issueType` | Page URLs, read live from `audit_issues` | none extra | Project member | Free |
| A3 | `createGrowthAction` | POST | `type, title, theme?, reason?, steps?, opportunity, effort, assigneeUserId?, dueDate?, targets?` | `{ actionId, alreadyExists }` | none extra | Project member | Free |
| A3 | `updateGrowthAction` | POST | `actionId, patch` | The action | `CONFLICT` (targets) | Project member | Free |
| A3 | `changeGrowthActionStatus` | POST | `actionIds[1..500], to: open\|in_progress\|done\|dismissed, note? (at most 500 characters)` | `{ changed, skipped[{ actionId, reason }] }` | none extra | Project member | Free |
| A3 | `listAssignableMembers` | GET | none | `[{ userId, name, email }]` | none extra | Project member | Free |
| A3 | `setContentRecommendationStatus` | POST | `recommendationId, status: done\|dismissed` | `{ ok }` | none extra | Project member | Free |
| A4 | `startActionContent` | POST | `actionId` | `{ itemId }` | none extra (the loser of a race returns the winner's item) | Project member | Free. Skips the paid prompt proposal. Article generation stays a separate paid step. |
| A4 | `submitActionIndexing` | POST | `actionId, urls[], confirmed: true` | `{ submitted, skipped[], errors[] }` | none extra | Project member | Free. Nothing is sent without `confirmed: true`. |
| A4 | `recheckGrowthAction` | POST | `actionId, confirmed?` (required for a schema re-check) | `{ started }` | `INSUFFICIENT_CREDITS` | Project member | Technical re-check is free. A schema re-check may use rendering credits on hosted, so it needs `confirmed`. |
| A5 | `getCitedPages` | GET | `class?, checkStatus?, q?` | Rows with citation counts, competitors and check date | none extra | Project member | Free. Reads stored data only. |
| A5 | `setCitedPageClass` | POST | `citedPageId, class` | The row | none extra | Project member | Free |
| A5 | `checkCitedPages` | POST | `citedPageIds?` | `{ started }` | none extra | Project member | Free. Starts the `citedPageCheck` job. At most 25 pages per run. Pages are never rendered. |
| A5 | `generateOutreachDraft` | POST | `actionId, maxCostUsd` | `{ draftMarkdown }` | `INSUFFICIENT_CREDITS`, `OPENROUTER_AUTH_FAILED`, `VALIDATION_ERROR` (estimate above `maxCostUsd`) | Project member | Paid model call, credit feature `outreach_draft`. The estimate comes from `getGrowthAction` (`outreachDraftEstimate`) and is shown first. Nothing is sent to anyone. |
| D1 | `getGrowthImpact` | GET | `actionId?, status?, q?` | Rows with before, after and change per metric and checkpoint | none extra | Project member | Free. Reads stored measurements. |

### Notes for the actions functions

- `getGrowthActions`: `view` is `review` or `tasks`. `type` is one of `GROWTH_ACTION_TYPES`. `status` is one of `GROWTH_ACTION_STATUSES`. The client filters by opportunity and assignee and sorts over the full set it holds, because every read runs a sync. The default order is the server's. Review: themes ordered by their best action, then theme name. Within a theme: opportunity (High first), score descending, effort ascending, `dedupe_key`. Tasks: score descending, opportunity, effort ascending, `dedupe_key`. A null score sorts last. The Issues, Analysis and Impact views have their own functions.
- `getGrowthIssues`: the client filters and sorts the full set. `issueType` is an audit issue type. `severity` is `critical`, `warning` or `info` (`IssueSeverity` in `src/shared/audit-issues.ts`). The four crawl-stop issue types are included, so every finding appears. `stillDetected` is the derived flag from the R4 rules in `research.md` (status is `done` or `measured`, a source is open, `detected_at` is after `done_at`, and `problem_resolved_at` is null).
- `getGrowthIssuePages`: only the pages of one issue type in one audit. Up to 25 are also saved as targets.
- `createGrowthAction`: for a user-created action, evidence may be empty, and the user must set `opportunity` and `effort`. If the dedupe key already exists, the existing action is returned with `alreadyExists: true`. The origin is `user`.
- `getGrowthAction`: `outreachDraftEstimate` is `{ costUsd, costCredits }` for an Outreach action and null without a model key or with a custom base URL. The client sends its `costUsd` as `maxCostUsd` to `generateOutreachDraft`. `baseline` (A2 reader, shared with `get_action`) holds the before-values captured when the action was marked done, and `searchFinalizedAt`, the point from which their Search Console values are final (FR-220). It is null until then. After-values and the `measured` status come with D1.
- `updateGrowthAction`: `patch` holds at least one of `title` (200), `theme` (80), `reason` (2000), `steps` (5000, Markdown), `opportunity`, `effort`, `assigneeUserId` (nullable), `dueDate` (nullable), plus `draftMarkdown` (nullable, at most 10,000) from A5 for Outreach. `targets` (1 to 25) is accepted for one action that has none. It returns `CONFLICT` when the action already has targets or another action has the resulting key, and `NOT_FOUND` for a prompt outside the project. It has no `status`: status changes go through `changeGrowthActionStatus`. For the other fields the last write wins. Editing text sets `text_edited_at`. Editing opportunity or effort sets `rating_edited_at`. These freeze the fields against import.
- `changeGrowthActionStatus`: one call changes up to 500 actions and reports counts, so a bulk "keep" or "dismiss" is one request (FR-202). `to` is `open`, `in_progress`, `done` or `dismissed`. `proposed`, `measured` and `no_longer_applies` are system-only and never accepted as `to`. From `proposed` a user can choose only `open` or `dismissed`. A user "reopen" from `done`, `measured` or `dismissed` goes to `open`. `update_action.status` over MCP uses the same enum. Legal transitions are defined in `data-model.md`, "Action status", and explained in `research.md` R3. An illegal transition is listed in `skipped` with its reason, not thrown. The write is one guarded batch on `last_event_id`. After a lost race the call retries once from the new status if that transition is legal, and otherwise lists the action in `skipped`. Every change appends a `growth_action_events` row with the user as actor.
  - The transitions beyond the original lifecycle are `in_progress` to `dismissed`, `open` to `done` (a user may do this directly), `proposed` to `done` only when a person marks it done at its source, and a user reopen of a `done`, `measured` or `dismissed` action to `open`. `no_longer_applies` returns only to `proposed`, by the system (FR-211, FR-212).
- `listAssignableMembers`: the list depends on the auth mode. Hosted and password mode read members joined with users. Every App reads the SDK member list. Cloudflare Access and local mode read the `user` rows that have no `member` row (T023).
- `setContentRecommendationStatus`: lives in `src/serverFunctions/content.ts` and is called by the new dismiss and done buttons on the Content list (FR-210). It sets `closed_by_user` on the recommendation to true, for `done` and for `dismissed`, and then runs `syncActions` with the user as actor. It does not accept `open`: reopening is done in Actions. This is the first user path that dismisses a content recommendation.
- `startActionContent`: creates or opens the content item with the brief and returns it so the client can open the wizard. For an Optimize action the origin is `optimize` and the item carries the page URL or `revisesItemId`. It claims `content_item_id` only while it is null.
- `submitActionIndexing`: content items go through `ContentService.requestIndexing`. Other URLs go through `IndexNowService.submitUrls`. The client shows a dialog that lists the URLs first.
- `recheckGrowthAction`:
  - Technical: starts the `actionRecheck` job for issue types a single page can decide, with at most 50 affected pages. No page reports it, so the action is `done` (`recheck_passed`). If some pages still report it, the status is unchanged and the page count is shown. If a page is unreadable, the status is unchanged and the reason is shown. Readiness signals count, free, over 1 to 50 pages. Other issue types, or more than 50 pages, return `VALIDATION_ERROR` and the client offers a new site audit instead.
  - Schema: needs `confirmed: true`, then calls `SchemaMarkupService.startCheck`, also for a signal-only action with one page and schema type, and not for several pages. `resolved` completes the action. A failed check leaves the action as it was.
  - A re-check already queued or running returns `CONFLICT`. A dead re-check is cleared on read by the stale takeover with outcome `failed`.
  - The state "Deployed, awaiting re-check" applies to a schema action marked done at its source (FR-210). Marking an action done never starts a check.
- `getCitedPages`: `class` is `listicle`, `directory`, `other` or `unknown`. `checkStatus` is `unchecked`, `checked` or `unreadable`. The UI shows `other` and `unknown` as one label, but both values are stored (FR-217). Rows come from URLs cited in at least 2 answers in the last 90 days, top 200.
- `setCitedPageClass`: sets `class_source` to `user`. A user's class is never overwritten by a later rule run.
- `generateOutreachDraft`: without a key the Outreach panel shows a template with fill-in fields, and this function is not called. This function is only for the paid draft. It stores the text in `draft_markdown` and the user can edit it.
- `getGrowthImpact`: the metrics are `ai_visibility`, `ai_citation_rate`, `gsc_clicks`, `gsc_impressions`, `gsc_position` and `rank_position`. The checkpoints are 2, 4 and 8 weeks. Each row is `compared` or `not_enough_data` with a reason (`too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed`, `reopened`, `branded_prompt`, and the derived `no_target`, which is never stored) or `pending`. The wording is "change after the action", never "caused". The stage 4 `measured` status itself is part of the spec's stage 4 scope.

## Growth analysis (`src/serverFunctions/growthAnalysis.ts`)

| PR | Function | Method | Input (beyond `projectId`) | Output | Errors | Access | Cost |
|---|---|---|---|---|---|---|---|
| B2 | `estimateGrowthAnalysis` | GET | none | `{ costUsd, costCredits, sources[], missing[], modelAvailable, activeAnalysisId }` | none extra | Project member | Free. Cost is 0 without a key. |
| B2 | `startGrowthAnalysis` | POST | `maxCostUsd` | `{ analysisId, capUsd }` | `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`) | Project member | Paid only for optional model text, credit feature `growth_analysis`. The analysis buys no third-party data. |
| B2 | `resumeGrowthAnalysis` | POST | `analysisId, maxCostUsd` | `{ analysisId }` | `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`) | Project member | Same as start. Proposals already written by the model are not paid again. |
| B2 | `listGrowthAnalyses` | GET | none | History rows | none extra | Project member | Free |
| B2 | `getGrowthAnalysis` | GET | `analysisId?` (default latest) | The full result | none extra | Project member | Free |
| D2 | `getAnalysisSchedule` | GET | none | The schedule and its estimate | none extra | Project member | Free |
| D2 | `setAnalysisSchedule` | POST | `interval, capUsd?` | The schedule and its estimate | none extra | Project member | Recurring paid. Off by default. |
| D2 | `markAnalysesViewed` | POST | none | `{ ok }` | none extra | Project member | Free |

### Notes for the analysis functions

- `estimateGrowthAnalysis`: with no key the cost is 0 and the run uses rule text only. With a key the estimate is `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`, raw. The number of proposals is unknown before the run, so the maximum of 10 is used. `ANALYSIS_CALL_MAX_USD` is null until T170 has measured it; until then the cost is 0 and `modelAvailable` is false, also with a key. `sources[]` lists the stored data that would be used, and `missing[]` names the sources that are not connected and what each would add. `activeAnalysisId` is set when a run is queued or running.
- `startGrowthAnalysis`: `DEFAULT_ANALYSIS_CAP_USD = null` means no default cap exists yet. The cap of a manual run is then the server's current estimate, which the user confirmed. Once the default is set, a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)`. `maxCostUsd` is only the refusal threshold: a larger value never raises the cap. If the server's current estimate is above `maxCostUsd`, the start is refused with `VALIDATION_ERROR` and the client refetches the estimate (see the shared rules). Before each model call, actual cost plus the call maximum must stay within the cap (FR-102). Otherwise the run finishes as `partial` with rule text. Only one run can be active for a project. A second start returns `CONFLICT` with the running id. The result is at most 10 new or returned proposals and at most 3 top steps.
- `resumeGrowthAnalysis`: only for status `interrupted`. Any other status returns `CONFLICT`. It uses the same estimate as a start and needs a new confirmation, with the same `VALIDATION_ERROR` refusal. `cap_usd` becomes `actual_cost_usd` plus the confirmed estimate, limited by the default cap once one exists. It creates a new workflow instance for the same row, repeats the free steps and skips proposals whose text source is already `model`. An `INSUFFICIENT_CREDITS` failure ends the run as `interrupted` with results kept.
- `getGrowthAnalysis`: the analysis status is `queued`, `running`, `completed`, `partial`, `interrupted` or `skipped`. A partial reason is `cap_reached`, `source_failed` or `model_failed`. An analysis never writes `credits`: running out of credits makes it `interrupted` with `INSUFFICIENT_CREDITS` so it can be resumed. A skip reason is `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The result has the summary and its source (`rule` or `model`), the ranked actions with outcome (`new`, `returned` or `existing`) and top-step number, and the inputs with status `used`, `empty`, `missing` or `failed` per source. A dead run is cleared to `interrupted` on read by the stale takeover.
- `setAnalysisSchedule`: `interval` is `off`, `weekly` or `monthly`. `capUsd` is required when the interval is not `off`. It records who enabled it.
  - **Open (D-5).** The schedule ships only after `DEFAULT_ANALYSIS_CAP_USD` is set from costs measured on 2 or 3 projects. While it is null, a schedule cannot be turned on. Once it is set, the scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. D-5 blocks D2.
- `markAnalysesViewed`: sets `viewed_at` for the project's scheduled runs and skips, which clears the dot on the Actions entry. No email is sent.

## AI Agent (`src/serverFunctions/sam.ts`)

| PR | Function | Method | Input (beyond `projectId`) | Output | Errors | Access | Cost |
|---|---|---|---|---|---|---|---|
| B3 | `startAnalysisConversation` | POST | `analysisId` | `{ sessionId }` | none extra | Project member | Free. No model call. |
| B3 | `getAgentSuggestions` | GET | none | `{ questions[] }` | none extra | Project member | Free |

### Notes for the AI Agent functions

- `startAnalysisConversation`: creates the chat session and title, then calls `SamChatAgent.importTranscript` with one assistant message built by rules: the summary, a table and absolute links. It runs no turn and adds no column.
  - It depends on an unverified point: whether the configured model accepts a history that starts with an assistant message. If not, a short user message ("Show me the results of this analysis") is imported first.
- `getAgentSuggestions`: returns up to 4 questions built by rules from current data, with the static list as the fallback.
- The rename to "AI Agent", the removed beta gate and the approval cards come with B3. They do not change these two functions.

## Content topics and plan (`src/serverFunctions/contentPlan.ts`)

| PR | Function | Method | Input (beyond `projectId`) | Output | Errors | Access | Cost |
|---|---|---|---|---|---|---|---|
| C2 | `estimateTopicBuild` | GET | none | Cost, and the counts of fresh and stale keyword data | none extra | Project member | Free |
| C2 | `startTopicBuild` | POST | `maxCostUsd` | `{ buildId }` | `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`) | Project member | Paid. DataForSEO keyword data and optional model grouping, credit feature `content_topics`. |
| C2 | `getContentTopics` | GET | `status?, recommendation?, intent?, source?, q?, sort?` | `{ topics[], setAside[], market, build, searchPeriod, missing[] }` | none extra | Project member | Free. Never buys data. |
| C2 | `getContentTopic` | GET | `topicId` | Keywords, pages, cannibalization, prompts and brief | none extra | Project member | Free |
| C2 | `refreshTopicSearchData` | POST | `days: 28\|90\|180` | `{ refreshed }` | none extra | Project member | Free. Repeats only the Search Console step. |
| C2 | `updateContentTopic` | POST | A discriminated `action`: `pin`, `unpin`, `reject`, `restore`, `rename`, `merge{ intoTopicId, keepActionId? }`, `split{ keywordIds, name }`, `moveKeywords{ keywordIds, topicId\|null }` | The changed topic or topics | `CONFLICT` for a merge of two topics that each have an action or article without `keepActionId` | Project member | Free |
| C3 | `getContentPlan` | GET | `from?, to?, q?` | `{ capacity, items[] }` | none extra | Project member | Free |
| C3 | `acceptContentTopics` | POST | `topicIds[]` | `{ accepted, linked }` | none extra | Project member | Free |
| C3 | `removePlanItem` | POST | `planItemId` | `{ topicId, actionId: string \| null }` | none extra | Project member | Free |
| C3 | `updatePlanItem` | POST | `planItemId, dueDate?, authorUserId?` | The item | none extra | Project member | Free |
| C3 | `setPlanCapacity` | POST | `perMonth` | The plan | none extra | Project member | Free |
| C3 | `getContentPlanOverview` | GET | `from, to` | Impressions (or null with a reason), plan results and best pages | none extra | Project member | Free |

### Notes for the topics and plan functions

- `estimateTopicBuild` and `startTopicBuild` are separate functions, and so are `acceptContentTopics` and `removePlanItem`. They are counted separately.
- `estimateTopicBuild`: uses the DataForSEO price table (Labs `0.012 + n × 0.00012` per call, Ads `0.09` per call). At the limits (1,000 Search Console queries, 5 competitors with 200 keywords each, 2,000 keywords per project) that is about $0.28 for metrics and $0.18 for competitors at raw cost, plus model calls. Keywords whose metrics were fetched in the last 30 days (fresh) are not bought again, and a keyword the provider omits is stored as a null row so it is not bought again. A refresh straight after a build estimates 0 for data.
- `startTopicBuild`: needs the confirmed `maxCostUsd`. The cap of a build is the server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold: a larger value never raises the cap, and `DEFAULT_ANALYSIS_CAP_USD` applies to analyses only. The cap is checked before each purchase and results are saved after each batch. If the current estimate is above `maxCostUsd` the start is refused with `VALIDATION_ERROR` and the client refetches the estimate. A build that runs out of credits ends as `partial` with `partial_reason` `credits`, because a build is not resumed. Only one build can be active, a second start returns `CONFLICT`. Without a model key the grouping is "Simple grouping" by rules. The market is the project's `location_code` and `language_code`, and the response of `getContentTopics` shows it.
- `getContentTopics`: `status` is `active`, `accepted`, `rejected` or `merged`. `recommendation` is `new_page`, `optimize` or `skip`. `intent` uses the existing keyword intent values, and `unknown` also matches topics without an intent. `source` is one of `search_console`, `search_volume`, `competitor`, `saved`, `fan_out` or `user`. `setAside[]` lists keywords set aside with the reason `competitor_brand`, `own_brand`, `off_offer` or `user`. `build.grouping_mode` is `rule` or `model`. `missing[]` names an unconnected source. Volume, difficulty and intent come from `keyword_metrics` and Search Console values come from the topic keywords. They carry their own dates and are never added together.
- `getContentTopic`: includes cannibalization (two or more own pages with impressions for one query in the chosen period) and the brief from `buildTopicBrief`, which names every empty part.
- `updateContentTopic`: a user decision (pinned, rejected, accepted, merged, edited, or keywords with `placement` of `user`) survives every later build and refresh. A merged topic stays as a row with status `merged` and keeps its action. Splitting leaves existing links with the original topic. Accepting is `acceptContentTopics`, not an action of this function. In `data-model.md` a topic moves from `accepted` or `rejected` back to `active`. Un-accepting uses `removePlanItem`, and `restore` handles `rejected`.
- `acceptContentTopics`: an accepted topic creates exactly one Content or Optimize action as `open`, linked both ways through `content_topics.action_id`. If an action with the same R1 key exists, or exactly one action belongs to topics merged into this one, it is linked instead, and a linked action that is still `proposed` moves to `open`. It creates the plan item and runs `fillCalendar`.
- `removePlanItem`: deletes the plan item, sets the topic back to `active` and refills the calendar (`fillCalendar`). It returns `{ topicId, actionId }`, where `actionId` is the topic's `action_id` or null. The action is unchanged and the topic keeps `action_id`, so accepting again links the same action. The user can dismiss the action separately. A started article is not touched. `{ accepted, linked }` belongs only to `acceptContentTopics`. Over MCP, `update_content_topic` has the operation `unaccept { topicId }` (C3), which calls the same service.
- `updatePlanItem`: a manual date sets `placed_by` to `user`, so a calendar refresh leaves it in place.
- `setPlanCapacity`: `perMonth` is 1 to 60. The shown default is 4. It reruns `fillCalendar`.
- `getContentPlanOverview`: the plan status is derived from the action and content item (`planned`, `writing`, `ready`, `published`, `dropped`) and is not stored.

## Fan-out queries (`src/serverFunctions/fanOut.ts`)

| PR | Function | Method | Input (beyond `projectId`) | Output | Errors | Access | Cost |
|---|---|---|---|---|---|---|---|
| F2 | `getFanOutQueries` | GET | `engine?, promptId?, from?, to?, q?, sort?` | `{ coverage[{ engine, supported, collected, answered }], rows[] }` | none extra | Project member | Free. Reads stored queries only. |
| F2 | `addFanOutQuery` | POST | `query` | `{ topicId, alreadyAdded }` | none extra | Project member | Free |

### Notes for the fan-out functions

- `getFanOutQueries`: "collected" means an answer has at least one stored query row. A missing or empty field reads "not collected" and is excluded from counts. Coverage is answers with rows out of answered answers. Engines that do not provide queries (Google AI Overview and AI Mode at the start) show `supported: false` and the label "This engine does not provide queries". The list of engines that provide them is `AI_FAN_OUT_ENGINES`.
- `addFanOutQuery`: stores the query as a topic keyword with source `fan_out`, and joins it to a matching topic or opens a new one. The calendar follows only when the topic is accepted. A second add of the same query returns `alreadyAdded: true`.
  - Adding to the plan means adding a topic (FR-404).
- Whether the scraper returns `fan_out_queries` at all is unconfirmed. It needs one real response before F2 is announced. The comparison run is approved but not run. No server function changes request settings, and the body built by `aiTrackingTaskBody` stays unchanged.

## Interfaces between modules

These are the internal functions the server functions call. They are listed so the PRs agree on names. They are not server functions.

```ts
// src/shared/growth-scoring.ts
scoreAction(f: { demand: number|null; gap: number|null; business: number|null; smallSample: boolean; effort: EffortLevel })
  : { score: number; opportunity: OpportunityLevel; confidence: number }
opportunityRose(from: OpportunityLevel, to: OpportunityLevel): boolean
// src/shared/action-keys.ts
actionUrlKey(url: string): string | null
actionKey(...)  // one function per row of the R1 table
// src/server/features/growth-actions/services
type ActionActor = { kind: ActionActorKind; userId: string|null; label: string|null }
type ActionCandidate = { dedupeKey; type; theme; title; reason; steps; effort; factors; smallSample; contentItemId?;
                         sources: CandidateSource[]; targets: CandidateTarget[]; evidence: CandidateEvidence[] }
importFindings(projectId): Promise<ActionCandidate[]>
syncActions(projectId, actor): Promise<void>            // + syncActionsQuietly
upsertCandidates(projectId, candidates, opts: { origin; actor; maxNew?: number }): Promise<UpsertResult[]>
changeStatus({ projectId, actionIds, to, actor, reason?, note? }): Promise<{ changed: number; skipped: … }>
```

- `upsertCandidates` is the only writer of candidates. Sync, analysis and topics all use it.
- `syncActions` runs before every actions read, after a user changes a source, and once a day from `dailyMaintenance`. The server functions that read actions (`getGrowthActions`, `getGrowthAction`, `getGrowthIssues`, `getGrowthAnalysis`) call it first, and so does `ContentService.listRecommendations` (as `syncActionsQuietly`), so the Content list never shows a row its action has closed. Workflows and the audit worker get no `syncActions` hook, and no action code is imported into the audit worker.
- `changeStatus` is the service behind `changeGrowthActionStatus` and `update_action`. `setContentRecommendationStatus` writes the source and then runs `syncActions` with the user as actor. Its guarded batch is the mechanism explained in `research.md` R3.
- The sync modules (`syncActions.ts`, `importFindings.ts` and the repositories) import source repositories only, never a source service, `GrowthActionService` or `actionSteps.ts`. `actionSteps.ts` and the job handlers may call source services. Source services may import `syncActions.ts` only. That keeps the import graph acyclic.

## Function count

Total: **41** server functions.

| Group | Count | Functions |
|---|---|---|
| Actions, A3 | 9 | `getGrowthActions`, `getGrowthAction`, `getGrowthIssues`, `getGrowthIssuePages`, `createGrowthAction`, `updateGrowthAction`, `changeGrowthActionStatus`, `listAssignableMembers`, `setContentRecommendationStatus` |
| Actions, A4 | 3 | `startActionContent`, `submitActionIndexing`, `recheckGrowthAction` |
| Actions, A5 | 4 | `getCitedPages`, `setCitedPageClass`, `checkCitedPages`, `generateOutreachDraft` |
| Analysis, B2 | 5 | `estimateGrowthAnalysis`, `startGrowthAnalysis`, `resumeGrowthAnalysis`, `listGrowthAnalyses`, `getGrowthAnalysis` |
| AI Agent, B3 | 2 | `startAnalysisConversation`, `getAgentSuggestions` |
| Topics, C2 | 6 | `estimateTopicBuild`, `startTopicBuild`, `getContentTopics`, `getContentTopic`, `refreshTopicSearchData`, `updateContentTopic` |
| Plan, C3 | 6 | `getContentPlan`, `acceptContentTopics`, `removePlanItem`, `updatePlanItem`, `setPlanCapacity`, `getContentPlanOverview` |
| Fan-out, F2 | 2 | `getFanOutQueries`, `addFanOutQuery` |
| Impact, D1 | 1 | `getGrowthImpact` |
| Schedule, D2 | 3 | `getAnalysisSchedule`, `setAnalysisSchedule`, `markAnalysesViewed` |

Functions by PR: A3 9, A4 3, A5 4, B2 5, B3 2, C2 6, C3 6, F2 2, D1 1, D2 3. A1, A2, B0, B1, C1 and F1 add no server function. Their read and write paths are reached through MCP tools and the services only.

PR A1 and A2 add `list_actions`, `get_action`, `create_action` and `update_action` as MCP tools before any UI function exists. The UI functions of A3 call the same services.

## Open points

- D-5 (default analysis cap) is open and blocks D2.
- **To verify in code or with a real response**: the cost per model call (`ANALYSIS_CALL_MAX_USD`), whether a model accepts a history starting with an assistant message, and the `fan_out_queries` field of the scraper.
