# Contract: growth jobs (internal)

This feature adds 5 new kinds to `GrowthJobPayload`, handled by `GrowthJobWorkflow` (`src/server/workflows/growthJobs.ts`). There is no new binding, queue or cron. Two kinds are paid and carry a customer. Three are free and carry none.

| Kind | Fields | Customer | PR | Cost |
|---|---|---|---|---|
| `actionRecheck` | `actionId` | no | A4 | free |
| `citedPageCheck` | none | no | A5 | free |
| `impactCapture` | none | no | A2 | free |
| `growthAnalysis` | `analysisId` | yes | B1 | optional model text |
| `topicBuild` | `buildId` | yes | C1 | keyword data and optional model grouping |

## Shared rules

- `subjectId` is a fresh UUID per attempt. `impactCapture` also uses a fresh UUID for both of its starts, because workflow instance ids must be unique and a date-based id would make a second start on the same day fail.
- Free steps use `FREE_STEP`. Paid steps use `SINGLE_ATTEMPT`, so a paid call is never retried. All steps go through `pgStep`.
- The 5-minute cron and the daily maintenance call no provider themselves. Anything that needs a provider starts a job with `startGrowthJob`. Free kinds start it with no customer, as `TrafficService.syncDueSitemaps` does. Paid kinds start it with a customer, because Every App gateway attribution needs a Workflow that carries the organization.
- A job that fails or is taken over leaves its row in an `interrupted` state (or clears its re-check fields), never in `running`. This applies only to `growthAnalysis`, `topicBuild` and `actionRecheck`. `citedPageCheck` and `impactCapture` move no row through queued or running.
- Workflow job status is checked on read with `growthJobStopped(env, instanceId, startedAt)`. A dead instance is taken over there, not by a background sweep.
- Every App transfer: a moved run row is taken over, because its instance is "missing".

## actionRecheck

Re-checks a Technical action's issue on the affected pages (R7).

- **Parameters**: `actionId`.
- **Applies to**: issue types that `runPageReporters` can decide from one page alone. Deep-page, multipage and link-graph types are excluded. At most 50 affected pages. Anything else gets a "run a new site audit" step instead, and the sync after that audit decides. Readiness signals are also covered, 1 to 50 pages, except `crawl`, bot errors and a cut-off readiness list.
- **Steps**: read the affected pages, fetch each with `fetchReadinessPage` (SSRF-safe, every redirect hop revalidated), build the page record with the shared `buildCrawledPage` helper, run `runPageReporters`, then write the outcome.
- **Outcome**: no page reports the issue, so the action becomes `done` (`recheck_passed`). Some pages still report it, so the status is unchanged and the action shows "still detected on N pages". Any page unreadable (unreachable, redirected, needs JavaScript, cut off, or the check does not apply), so the status is unchanged and the reason is shown. A cut-off page is readable for `broken-page` and server errors. A failed re-check never changes the status.
- **Admission and billing**: free, no customer, no admission check. Pages are never rendered, so no rendering credits are used.
- **Idempotency**: the action holds `recheck_status` (`queued` or `running`), `recheck_id` and `recheck_started_at`. A second re-check while one is live is refused. `subjectId` is a fresh UUID per attempt.
- **Stale takeover**: on read, `growthJobStopped(env, recheck_id, recheck_started_at)` clears a dead re-check with outcome `failed`, and the action keeps its status.
- **Schema actions** do not use this job. They use `SchemaMarkupService.startCheck(page)` after the user confirms (a JavaScript page may use rendering credits on hosted).

## citedPageCheck

Checks whether the brand is named on cited listicle and directory pages (R12).

- **Parameters**: none. The pages are chosen from stored data: URLs cited in at least 2 answers in the last 90 days, top 200.
- **Steps**: pick at most 25 pages per run, unchecked first, then those older than 30 days. For each, `fetchReadinessPage`, then `htmlToMarkdown`, `markdownToText` and `matchAiBrand` for the own brand and each competitor. A link to the brand's domain also counts as naming it. Replace the page's competitor list and write the check result.
- **Outcome per page**: `checked` with `brand_present` true or false. A failed fetch, a JavaScript shell, or a body that reached `MAX_HTML_BYTES` without the brand is `unreadable`, never "missing". Unreadable pages never produce a proposal.
- **Start**: a quiet last step of `AiVisibilityWorkflow`, after the late reads, settlement and late assessment, classifies pages and starts the job if pages are due. A button in the app starts it too.
- **Admission and billing**: free, no customer. The page fetch is a plain fetch with no rendering.
- **Idempotency**: `findLiveRecentGrowthJob` prevents parallel jobs for a project. A user's class is never overwritten.
- **Stale takeover**: not needed. The job moves no status row through queued or running. A dead instance leaves its pages due (`cited_pages.check_status = unchecked`, or older than 30 days), and the next start picks them up. `findLiveRecentGrowthJob` clears the dead registry row. A2 widens its `kind` parameter from `GrowthJobParams["kind"]` to `GrowthJobPayload["kind"]`, because these kinds carry no customer.

## impactCapture

Captures before-values and checkpoints for done actions (R13).

- **Parameters**: none. It works from stored baselines and measurements.
- **Steps**: (1) find baselines that still lack rows and repair them; (2) fetch Search Console values for new completions at once, as provisional; (3) once a completion day is at least 3 days old (FR-220), repeat the Search Console fetch and set `search_finalized_at`; (4) **D1**: compute due checkpoints (2, 4 and 8 weeks) and write `compared` or `not_enough_data`; (5) **D1**: move an action from `done` to `measured` on its first `compared` row. A2 ships steps 1 to 3 only, with no checkpoint code, and `get_action` and `getGrowthAction` return only the stored `baseline`; checkpoint data arrives with D1.
- **Due**: the window end plus 1 day for prompts and keywords, plus 4 days for Search Console.
- **Start**: the daily maintenance tick starts it. A completion also starts it, so provisional Search Console values appear at once. Prompt and keyword before-values are written with the completion itself, right after the batch, not by this job.
- **Admission and billing**: free, no customer. Search Console is a free API. No paid collection is ever started. Capture errors never block a completion, and the next tick repairs the gap.
- **Idempotency**: `subjectId` is a fresh UUID for both starts. Before either start, `findLiveRecentGrowthJob(env, projectId, 'impactCapture', 10 * 60_000)` must return null. Otherwise the start is skipped, and the next daily run captures what is missing. The job is free and idempotent: it upserts on `(baseline_id, weeks, metric, target_key)`. Measurements are unique per baseline, weeks, metric and target. On a second completion, the old baseline gets `superseded_at` and its pending rows become `not_enough_data` with reason `reopened`.
- **Stale takeover**: not needed. The job moves no status row through queued or running. A dead instance leaves its measurements `pending`, which means work is due and blocks nothing, and the next start picks them up. `findLiveRecentGrowthJob` clears the dead registry row.

## growthAnalysis

The rule-ranked analysis of the project's stored data (R8, R9, R20).

- **Parameters**: `analysisId`, the row in `growth_analyses`.
- **Steps**, in order:
  1. `start` (free). Checks credits here, because the cron must not call Autumn on Every App.
  2. `sync` (free). Runs `syncActions`.
  3. `collect-<source>`, one per source, each failure-tolerant, each writing a `growth_analysis_inputs` row. The 12 sources are `ai_visibility`, `search_console`, `analytics`, `rank_tracking`, `audit`, `readiness`, `schema`, `indexing`, `cited_pages`, `brand_analysis`, `bot_traffic` and `content_topics`. Windows: AI visibility, brand analysis and bot traffic over 28 days; Search Console over 28 days ending 3 days ago, compared with the previous 28; the same for GA4; the newest completed audit, readiness audit and schema check; indexing and cited-page state as stored; rank snapshots, latest against at least 7 days earlier; topics from C2.
  4. `propose` (free). Scores candidates, applies the return rule and the evidence gate, and writes at most 10 new or returned actions and the ranked links. The top 3 steps are chosen over new actions and existing `proposed`, `open` and `in_progress` ones.
  5. `text-<i>` (paid, `SINGLE_ATTEMPT`). Five proposals per call, saved in the same step.
  6. `summary` (paid, `SINGLE_ATTEMPT`).
  7. `complete`.
- **The analysis buys no third-party data.** It reads stored data, free Google APIs and free page fetches. Models only write text and never supply numbers.
- **Admission and billing**: each model call goes through `withResearchAdmission` and `billOpenRouterStep(customer, "growth_analysis", …)`. The same usage is added to `actual_cost_usd`. There is no monthly allowance. Without a key, the estimate is 0 and every step falls back to rule text. With a key, the estimate is `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD` , and 0 while that constant is null. It uses the maximum number of proposals, because the real number is unknown before the run, so the estimate uses the maximum number of proposals. All USD values are raw provider cost. On hosted, `costCredits = creditsForProviderUsd(costUsd)` and the UI shows credits.
- **Cost cap**: the client sends `maxCostUsd` from the estimate, and the server recomputes it and refuses if the current estimate is higher. `DEFAULT_ANALYSIS_CAP_USD = null` means no default cap exists yet (D-5, open), and it stays null until 2 or 3 projects are measured. The cap of a manual run is then the server's current estimate, which the user confirmed. While it is null, a schedule cannot be turned on. Once it is set, a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)` and a scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. `maxCostUsd` is only the refusal threshold, and a larger value never raises the cap. Before each model call, actual cost plus the per-call maximum must be at most the cap. Otherwise the run ends as `partial` (`cap_reached`) with rule text. The per-call maximum is null until T170 has measured it, and no model call starts while it is null. The job stops after any call that goes over it, so at most one call can overrun (FR-102).
- **Idempotency**: a partial unique index on `growth_analyses` allows one row with status `queued` or `running` per project. A second start gets `CONFLICT` with the running id. Proposals are written through `upsertCandidates` with deterministic keys, so a rerun on the same data gives the same order and no duplicates.
- **Stale takeover**: a failed job or a stale takeover (a dead or missing instance) sets the run to `interrupted` with the error code, and a new run can start. `INSUFFICIENT_CREDITS` also ends in `interrupted`, with results kept. An analysis never writes `partial_reason = credits`, so it can be resumed.
- **Resume**: uses the same estimate and needs a new confirmation. `cap_usd` becomes `actual_cost_usd` plus the confirmed estimate, limited by the default cap once one exists. It creates a new workflow instance for the same row and repeats the free steps and skips proposals whose text source is already `model`, and a saved model summary, so no paid text is repeated.
- **Statuses**: `queued`, `running`, `completed`, `partial`, `interrupted`, `skipped`. `interrupted` goes back to `queued` on resume. `skipped` is final.
- **Scheduled runs**: the 5-minute cron runs `runScheduledGrowthAnalyses(env)`. It does a bounded due query, then a conditional claim that advances `analysis_next_run_at`, then starts the job with the `system` user as customer. A skip inserts a `skipped` row with reason `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The schedule ships only after the default cap is set from measured costs (D2).

## topicBuild

Builds content topics from search demand (R14, R15).

- **Parameters**: `buildId`, the row in `content_topic_builds`.
- **Steps**, in order:

  | # | Step | Policy |
  |---|---|---|
  | 1 | `start` | FREE_STEP |
  | 2 | `collect-search` (Search Console queries and pages) | FREE_STEP |
  | 3 | `collect-stored` (saved and research keywords; fan-out keywords from F2) | FREE_STEP |
  | 4 | `competitor-<i>`, one per competitor | SINGLE_ATTEMPT, paid |
  | 5 | `metrics-<i>`, at most 700 keywords | SINGLE_ATTEMPT, paid |
  | 6 | `set-aside` (rules) | FREE_STEP |
  | 7 | `group-<i>`, at most 150 keywords, only with a key | SINGLE_ATTEMPT, paid |
  | 8 | `group-rules` (everything not validly grouped) | FREE_STEP |
  | 9 | `match-score-save` | FREE_STEP |
  | 10 | `complete` | FREE_STEP |

- **Step policy**: each paid step checks the cap, buys, and saves its result and cost in the same step. It is never retried. It catches its own failure and returns an outcome, so the build continues: a failed competitor is skipped, failed metrics stay "no data", failed grouping falls back to rules. After `cap_reached` or `credits`, no further paid step runs. The build then ends as `partial`.
- **Limits**: 1,000 Search Console queries over 90 days, 5 competitors with 200 keywords each, 2,000 keywords per project, plus saved and fan-out keywords. The market is the project's `location_code` and `language_code`.
- **Grouping**: without a key, a rule grouping labelled "Simple grouping". With a key, batches of 150 keywords plus existing topic names. The model maps keyword ids to topics and never supplies numbers. Missing or invalid ids fall back to the rule. User decisions win: user-placed keywords and pinned, rejected, accepted, merged or edited topics are never changed.
- **Admission and billing**: the paid steps are the competitor and metrics fetches and the model grouping. Keyword data goes through the metered `createDataforseoClient` (`fetchKeywordMetricsForList` and `rankedKeywords`) with credit feature `content_topics`. Model calls go through `withResearchAdmission`. The estimate uses `dataforseoPricing`: Labs at `0.012 + n × 0.00012` per call, Ads at `0.09` per call. At the limits that is about $0.28 for metrics and $0.18 for competitors, raw, plus model calls.
- **Cost cap**: the cap is the server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold (`VALIDATION_ERROR` when the estimate is higher), and a larger value never raises the cap. `DEFAULT_ANALYSIS_CAP_USD` applies to analyses only. The cap is checked before each purchase, and results are saved after each batch, so a new build never rebuys. A volume the provider omits is saved as a null row, so it is not bought again. A fetch that returns nothing is still logged in `content_keyword_fetches`, so it counts as fetched. Data is current if `fetched_at` is within 30 days.
- **Idempotency**: a partial unique index on `content_topic_builds` allows one `queued` or `running` row per project. Keywords are unique per project, and keyword metrics are cached in `keyword_metrics`.
- **Stale takeover**: the job could not start, failed unexpectedly, or was taken over by `growthJobStopped(env, instance_id, created_at)` with a limit of 3 hours, so the build becomes `interrupted` and `error` holds the code. The takeover runs on `getContentTopics`, `get_content_topics`, `estimateTopicBuild` and before a start. A build is not resumed: a new build is the resume, and saved metrics and logged competitor fetches are still current, so they are not bought again. Model grouping may run again in a new build. A refresh of the Search Console period (28, 90 or 180 days) repeats only the free step and is not a job.
- **Statuses**: `queued → running → completed | partial | interrupted`. All three end states are final. `partial` means the build finished with the cap reached, credits exhausted, or a source or model failure. `partial_reason` uses the same enum as `growth_analyses` (`cap_reached`, `credits`, `source_failed`, `model_failed`). A topic build that runs out of credits writes `partial` with `credits`, because it is not resumed.
