# Research: SEO Monitoring and Alerts

Each decision lists what was chosen, why, and what lost. Code facts are in plan.md.

## R1. Scheduling: per-monitor `next_check_at`, claimed on the 5-minute tick

**Decision**: One row per project and monitor in `monitor_schedules` with `frequency`, `next_check_at`, `last_success_at` and `last_skip_reason`. A new `runScheduledMonitoring(env)` joins the existing `Promise.allSettled` list in the `*/5` branch of `scheduled` in `src/server.ts`. It selects due rows (oldest first, capped per tick), claims each with a compare-and-set on `next_check_at` (the `claimDueConfig` pattern), advances the schedule, and starts one `MonitorRunWorkflow` instance per claimed row.

**Rationale**: It matches how Rank Tracker and AI Visibility already schedule work. It also works in self-hosted Docker, whose scheduler fires only `*/5`, never `17 3`. Per-monitor rows let daily and weekly monitors of one project advance independently.

**Alternatives**: A daily cron (rejected: Docker never fires it). One profile-level `next_run` (rejected: monitors have different frequencies, so one failing monitor would hold the others back). Running monitors inline in the cron tick (rejected: no durable retries, and the tick has a CPU budget).

## R2. One new workflow, `MonitorRunWorkflow`

**Decision**: Add a Cloudflare Workflow class with steps `collect` → `validate` → `store` → `evaluate` → `notify`. Each step is idempotent and keyed by the `monitor_runs.id` row created at claim time. Declare it in `wrangler.jsonc`, `wrangler.standalone.json` and `everyapp.config.ts` (`MONITOR_RUN_WORKFLOW`).

**Rationale**: Durable retries per step (FR-004), the same shape as `RankCheckWorkflow`, and one place for the shared validate, evaluate and notify path. The collector is chosen by `monitor` type.

**Alternatives**: Reusing `GrowthJobWorkflow` (rejected: its steps and job table are built for paid single-shot jobs with a confirmed estimate, and overloading it blurs both). One workflow per monitor type (rejected: seven bindings for the same pipeline).

## R3. Rankings: evaluate Rank Tracker runs; priority keywords by daily subset runs

**Decision**: The rankings monitor does not fetch SERPs. Its evaluation, baseline handling, `last_success_at` update and notifications go through the same `evaluateRun` path as workflow monitors, so tracker-driven runs behave exactly like scheduled ones.

- **Evaluation**: when a `rank_check_runs` row completes (`RankCheckWorkflow` final step), it calls `MonitoringService.onRankRunCompleted(runId)`. That writes metric snapshots from that run's `rank_snapshots` and evaluates the rules.
- **Priority keywords**: these are `monitored_assets` rows pointing at `rank_tracking_keywords`. The monitoring schedule for `rankings_priority` starts a daily subset run through the existing `beginRankCheckRun({ trigger: "scheduled", keywordIds })` path (`is_subset_run`).
- **Other keywords**: enabling monitoring raises `rank_tracking_configs.schedule_interval` to the rankings monitor's frequency (`weekly`, or `daily` when the user picks daily) when the tracker is slower, and remembers the previous value in `monitoring_profiles.previous_rank_interval`, so disabling restores it (FR-005a). With rankings set to daily the whole tracker runs daily, so no priority subset run is needed.
- **Failed and missing readings**: a failed reading writes no `rank_snapshots` row, so the keyword has no snapshot and is skipped. A `position = null` ("not found") counts only after a second consecutive successful reading also returns null.
- **Cost preview**: only the subset runs added by monitoring, plus the difference between the old and new tracker interval, using `estimateScheduledRankCheckCredits` from `src/shared/rank-tracking.ts`.
- **Same-day check**: when the tracker's own full run already checked a keyword that day, the subset run skips it, so the same paid check never runs twice on one day (FR-005).

**Rationale**: One ranking history and no double charges (clarification 3). Subset runs and their billing already exist.

**Alternatives**: Per-keyword frequency on `rank_tracking_keywords` (rejected: it would change the tracker's scheduling and run model for one consumer). A separate monitoring SERP fetch (rejected by clarification 3).

## R4. Backlinks: a current-state link table plus change rows, not weekly copies

**Decision**:

- **Domains**: each run pages `/v3/backlinks/referring_domains/live` for the whole profile (all referring domains with rank, backlinks count, first seen and spam score). It stores the domain set in `monitored_backlink_domains` with `first_seen_run_id`, `last_seen_run_id` and `lost_run_id`.
- **Links**: it calls `/v3/backlinks/backlinks/live` with `status: "live"`, ordered `dofollow desc` with money-page targets first, and keeps up to N = 20 links per domain in code (FR-030). For watched and important domains it makes extra calls filtered by `domain_from`, without a cap.
- **Provider-confirmed losses**: one more call with `status: "lost"`, filtered to `lost_date > previous run`, returns the links the provider itself marks as lost.
- **Storage**: links live in `monitored_backlinks` (one row per source URL, target URL and anchor-independent link identity) with the current anchor, follow type, target, `last_seen_run_id` and `lost_run_id`.
- **Diff**: each run compares the provider data with the stored state and writes `backlink_changes` rows (`new_link`, `lost_link`, `new_domain`, `lost_domain`, `anchor_changed`, `target_changed`, `follow_changed`, `broken`, `spam_spike`) with old and new values.
- **When a link counts as lost**: only when the provider lists it as lost, or its domain no longer appears in the referring domains. A stored link that is simply missing from the capped live page is not lost; it is marked `out_of_sample` (FR-030a).
- **Broken links**: from `is_broken`.
- **Spam**: new links with `backlink_spam_score ≥ 40` (`DEFAULT_BACKLINKS_SPAM_THRESHOLD`). A spike is when their count in one run exceeds the rule threshold.
- **Billing**: every call goes through `meterDataforseoCall`. The estimate is `BACKLINKS_TASK_USD × calls + BACKLINKS_ROW_USD × expected rows`, from the last run's row counts, or from `/backlinks/summary/live` counts before the first run.
- **Row cap**: at most 20,000 link rows per run. Past the cap, lower-priority domains get fewer links, and the run is marked partial for link-level rules only.

**Rationale**: A copy of the full snapshot every week multiplies storage for no gain. A current-state table plus a change log keeps relationships explicit (AGENTS.md: normalized data) and gives the change history directly. Asking the provider for lost links avoids false losses caused by the cap.

**Alternatives**:
- Weekly full link copies (rejected: storage grows with size × weeks).
- The existing `backlink_snapshots` table (rejected: aggregate counts only, documented as no longer written).
- Inferring every loss from absence (rejected: the cap makes absence ambiguous).

## R5. Indexation: free direct fetches with existing SSRF-safe helpers

**Decision**:

- **Pages checked**: the priority pages, plus a stable sample of up to 100 sitemap URLs (hash of URL, so the same URLs every day), checked daily.
- **Fetching**: `fetchReadinessPage` gives status, final URL, HTML and `X-Robots-Tag`, with manual redirect validation per `docs/maintainers/review-guidelines.md`. `analyzeHtml` reads the robots meta and canonical.
- **robots.txt and sitemap**: `fetchRobotsTxt` with `parseRobotsTxt`, and `discoverSitemapEntries`.
- **Metrics**: `indexable_pages` (sampled pages that answer 200, have no `noindex` and have a self or absent canonical), `server_error_share`, per-page `http_status`, `noindex`, `canonical_target` and `robots_blocked`, plus `sitemap_urls`.
- **Batching and retries**: pages are fetched in batches of 25 per workflow step. A network failure or timeout is retried once in the next step, and then recorded as `data_quality = failed` for that page, never as a 5xx (spec: a single transient failure is not an incident).
- **Redirected home page**: a home page that redirects to another host is recorded as `home_redirect_host` and evaluated as a critical state change.

**Rationale**: No credits, reuses vetted fetch and SSRF code, and a stable sample keeps percentages comparable from day to day.

**Alternatives**: A daily site audit crawl (rejected: heavy and paid; the full crawl stays monthly or manual). Random sampling (rejected: day-to-day noise in percentage rules).

## R6. Search Console: the API's final data only

**Decision**: Query `searchAnalytics` with dimension `date` and `dataState: "final"` (the API default, which returns only finalized days). The current window is the 7 most recent days returned, the previous window is the 7 days before them, and the baseline is the 28 days before the current window. If fewer than 7 final days exist in a window, the measurement is `partial` and no rule fires. Metrics: `organic_clicks`, `impressions`, `ctr`, `average_position`, at project scope.

**Rationale**: It meets FR-022 by construction instead of guessing a lag of 2 to 3 days. Totals reuse `sumSearchTotals`.

**Alternatives**: A fixed 3-day cutoff (rejected: Google's lag varies, and the API states which days are final). `dataState: "all"` (rejected: includes unfinished days).

## R7. Google Analytics: drop today and yesterday

**Decision**: Use `Ga4OrganicOverviewService` reports with the organic filter and a daily `date` dimension. Windows end on the day before yesterday in the property time zone. Metrics: `organic_sessions`, `organic_key_events`, `organic_transactions`, `organic_revenue`. The minimum sample is per metric (default 50 key events or 30 transactions in the comparison window).

**Rationale**: GA4 can reprocess the previous day for up to 48 hours. Dropping yesterday too is stricter than FR-022 ("exclude the current day") and avoids the same false drop seen with GSC.

**Alternatives**: Only today (rejected: yesterday is often still incomplete).

## R8. Performance: weekly DataForSEO Lighthouse on priority pages

**Decision**: Use `src/server/lib/dataforseo/lighthouse.ts` (`LIGHTHOUSE_LIVE_USD = 0.005` per page) for at most 10 priority pages, mobile, weekly. Parse with `lighthouseStoredPayload` (`lcp_ms`, `inp_ms`, `cls`, `ttfb_ms`, performance score). This is a paid monitor in the cost preview.

**Rationale**: The same source and parser as the site audit (FR-005). The cost is small and predictable.

**Alternatives**: The PageSpeed Insights API (rejected: no existing integration, and it needs its own key and quota). Reusing the last site audit's Lighthouse (rejected: audits are not weekly).

## R9. AI Visibility: evaluate completed tracker runs

**Decision**: When an `ai_runs` row reaches `completed` or `partial`, call `MonitoringService.onAiRunCompleted(runId)`. Store `brand_visibility` (mention rate over answered observations, as computed in `aiVisibilityTrend.ts`) and `owned_citation_rate`. The "two runs" rule compares each of the last two runs with the run before them, and both must exceed the threshold. Monitoring requires a tracker schedule of weekly or more frequent and raises a slower one, restoring it on disable (same as R3).

**Rationale**: No extra spend; the tracker already runs on its schedule.

**Alternatives**: A separate monitoring prompt run (rejected: double spend).

## R10. SSL expiry: Certificate Transparency lookup

**Decision**: Workers `fetch` cannot read the peer certificate. Daily, query the public Certificate Transparency search (crt.sh JSON) for the project host, take the newest certificate that covers the host and is valid today, and store `ssl_days_left`. If the lookup fails or finds nothing, the measurement is `failed`, so no incident and no resolution. Ships with P3.

**Rationale**: Free, no credentials. A failed renewal shows up as no newer certificate, which is the failure the rule exists to catch.

**Alternatives**:
- DataForSEO On-Page `ssl_info` (rejected: needs a crawl task, which is paid and slow).
- SSL Labs API (rejected: strict rate limits).
- A TCP socket TLS handshake (rejected: Workers' `connect()` does not expose certificate details).

**Risk**: a certificate that was issued but never deployed is reported as fine. This is accepted for a warning-level signal and documented in the user docs.

## R11. Rule engine: rule kinds in code, thresholds in rows

**Decision**:

- **Rule kinds**: a closed set `MONITOR_RULE_KINDS` in `src/shared/monitoring/rules.ts`, for example `page_noindex`, `indexable_drop_pct`, `server_error_key_page`, `server_error_share`, `robots_blocks_key_page`, `sitemap_drop_pct`, `rank_drop_positions`, `rank_band_exit`, `gsc_clicks_drop_pct`, `ga_conversions_drop_pct`, `backlink_domain_lost_marked`, `backlink_domains_lost_count`, `backlink_important_lost_count`, `backlink_domains_lost_share`, `backlink_page_dofollow_lost`, `backlink_page_links_drop_pct`, `backlink_spam_spike`, `perf_threshold`, `ai_visibility_drop_points`, `ssl_expiry_days` and `source_disconnected`. Each kind has a pure evaluator `(measurements, rule) → findings[]`.
- **Rule rows**: `threshold_rules` stores one row per project, kind and severity, with `metric`, `scope_type`, `comparison`, `window_days`, `operator`, `threshold_value`, `minimum_sample`, `cooldown_hours`, `enabled`, `muted_until` and `preset_value`.
- **Presets**: plain data in `src/shared/monitoring/presets.ts`.

**Rationale**: Evaluators stay pure and testable with fixtures. Thresholds stay editable without free-form expressions. Critical and warning are two rows, so each can be edited or disabled on its own (spec table).

**Alternatives**: A generic expression language (rejected: speculative, hard to validate, and the spec needs fixed kinds). JSON rule bodies (rejected: AGENTS.md forbids encoding relational data in JSON, and columns are queryable).

## R12. Incident identity and dedup

**Decision**:

- **Identity**: `incident_key = rule_kind + scope_type + scope_key`, for example `rank_drop_positions:keyword:<rankKeywordId>`. Critical and warning rows of the same kind share the key, so an escalation updates the same incident (FR-055).
- **Uniqueness**: a partial unique index on `(project_id, incident_key)` where `status <> 'resolved'` makes "one open incident per problem" a database invariant. Rank Tracker already uses a partial unique index, so both dialects support it.
- **On fire**: upsert into the open incident, otherwise reopen a resolved one whose `resolved_at` is within `cooldown_hours` (FR-054), otherwise insert.
- **On no fire with complete data**: resolve.
- **History**: every change appends an `incident_events` row.

**Rationale**: Dedup holds under concurrent workflow retries without application locks.

**Alternatives**: Application-level check-then-insert (rejected: races between retries). Per-severity keys (rejected: escalation would open a second incident).

## R13. Notifications: a new in-app inbox, Loops for email

**Decision**:

- **In-app**: there is no notification table or bell today. Add `monitoring_notifications` (one row per recipient per run group: project, kind, incident ids through `monitoring_notification_incidents`, `read_at`) and a bell in the app header that shows only monitoring notifications.
- **Email**: one Loops transactional template, `LOOPS_MONITORING_ALERT_TEMPLATE_ID`, sent with `sendLoopsTransactionalEmail` and an idempotency key `run:<runId>:user:<userId>`.
- **Self-host**: without `LOOPS_API_KEY` email is skipped, and the settings say email is unavailable.
- **Recipients** (FR-060): responsible members, plus the assignee, plus opt-ins, filtered by each person's severity preference.
- **Grouping**: by run (FR-062). The digest (P3) is a Loops event with a weekly payload.

**Rationale**: It reuses the only email path, and the in-app inbox is required by FR-060.

**Alternatives**: A general notification system for the whole app (rejected: speculative; this one is scoped to monitoring and can be generalized later). Email through another provider (rejected: Loops is the existing sender).

## R14. Billing and per-project limits

**Decision**:

- **Charging**: paid collectors use `createDataforseoClient(customer)` with the system customer `{ userId: "system", organizationId, projectId }`, as scheduled rank checks do, and the hosted paid-plan check. Each `monitor_runs` row records `credits_used` from settled metering.
- **Per-project limit**: before a paid run, `credits used this UTC month + run estimate ≤ monthly_credit_limit`, or the run is skipped with `last_skip_reason = 'project_limit'` and a `credit_limit_reached` warning incident.
- **Insufficient credits**: `INSUFFICIENT_CREDITS` is recorded as `insufficient_credits` and raises the same incident kind.
- **Self-host**: monitors run without credits, and the preview shows estimated provider USD instead (`creditsForProviderUsd` inverse is not needed; the USD figure is shown).
- **Estimate**: `MonitoringCostService.estimate(profileDraft)` sums the per-monitor estimates (R3, R4, R8, R9) per month.

**Rationale**: Same metering seam as every paid feature (review guidelines: billing seams). UTC months match billing periods.

**Alternatives**: Holding credits for the whole month up front (rejected: locks balance the organization may need elsewhere).

## R15. Action from incident

**Decision**:

- **Creation**: call `createAction` from `src/server/features/growth-actions/services/editActions.ts` with a new source kind `monitoring_incident`, `dedupeKey = monitoring_incident:<incidentId>`, origin `user` (or `agent` from MCP), and type mapped by area: indexation and performance → `technical`, rankings → `optimize`, backlinks → `outreach`, traffic → `other`, AI Visibility → `facts`.
- **Evidence**: `createAction` writes no evidence today, so a small extension inserts `growth_action_evidence` rows (`metric` and `link` kinds) from the incident evidence.
- **Link**: the incident stores `action_id`, and status moves to `in_progress`.

**Rationale**: Reuses the Actions model, assignees and lifecycle. `dedupeKey` makes the button idempotent.

**Alternatives**: A separate monitoring task list (rejected: duplicates Actions).

## R16. Health score

**Decision**:

- **Area score**: `max(0, 100 − 35 × open critical − 10 × open warning)` in that area, counting muted incidents. Areas without an enabled, connected monitor are omitted and their weights renormalized (FR-081). Weights are as in FR-080.
- **Cap**: 59 while an open critical incident targets the home page or a money page (FR-082).
- **Storage**: computed after every evaluation and stored once per project per day in `monitoring_health_scores` (latest value of the day), with columns per area and `cap_incident_id`.

**Rationale**: Explainable ("2 critical incidents in backlinks"), deterministic and cheap. It satisfies the spec's fixed weights and cap, and the area formula was deferred to planning.

**Alternatives**: Scores derived from raw metric levels (rejected: needs per-site norms that do not exist yet; can come later with anomaly detection).

## R17. Retention

**Decision**: `runDailyMaintenance` deletes `metric_snapshots`, `backlink_changes` and `monitor_runs` older than 13 months, and notifications older than 90 days. Incidents are kept until the project is deleted.

**Rationale**: FR-024. The existing maintenance hook runs on `*/5` with its own daily guard, so it works on Docker too.

## R18. Screens and routes

**Decision**:

- `src/routes/_app/p/$projectId/monitoring.tsx`: the project dashboard, with tabs Overview, Alerts, Backlink changes and Settings (the setup wizard on first open).
- `src/routes/_app/monitoring.tsx`: the agency dashboard, across the active organization's projects.
- `src/routes/_app/monitoring_.alerts.tsx`: the alert center, with filters in URL search params validated by Zod.
- The header bell lists notifications.

**Rationale**: Project tools live under `/p/$projectId`. Organization-wide views follow `projects.tsx` at the `_app` level.

## R19. Agent tools

**Decision**: Six MCP tools in `src/server/mcp/tools/monitoring-tools.ts`:

- `list_monitoring_incidents`
- `get_monitoring_incident`
- `get_monitoring_summary`
- `update_monitoring_incident` (status, mute, assignee)
- `create_action_from_incident`
- `get_backlink_changes`

None of them enables monitoring or edits configuration (FR-096). All use `withMcpProjectAuth`, and `list_monitoring_incidents` without `projectId` lists the organization's incidents. One plugin version bump in the PR that adds them.

**Rationale**: Clarification 4. `get_backlink_changes` is read-only and lets an agent explain a backlink incident.
