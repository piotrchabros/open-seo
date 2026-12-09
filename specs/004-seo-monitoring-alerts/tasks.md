---
description: "Task list for SEO Monitoring and Alerts"
---

# Tasks: SEO Monitoring and Alerts

**Input**: Design documents from `specs/004-seo-monitoring-alerts/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (rules.md, interfaces.md), quickstart.md

**Tests**: the spec's acceptance criteria and success criteria (SC-001 to SC-009) are invariants that could regress silently, so the pure evaluators get fixture tests and the incident, isolation and billing paths get service tests through public entry points. Nothing else gets tests. Load the `test-audit` skill before writing any test.

**Organization**: tasks are grouped by user story. Each task names its PR from plan.md (A1, A2, B1–B4, C1, C2, D1–D3, E1, E2, F1).

## Format: `[ID] [P?] [Story] (PR) Description`

- **[P]**: touches other files than the tasks next to it and depends on no incomplete task.
- **[Story]**: US1 to US11 from spec.md. Setup, Foundational and Polish tasks have none.
- **Sub-bullets** are part of the task.

## Rules that apply to every task

- **Schema**:
  - Both dialects: `src/db/monitoring.schema.ts` and `src/db/pg/monitoring.schema.ts`. Register the tables in `src/db/schema.ts`, `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and `src/db/schema-parity.test.ts`.
  - Run `pnpm db:generate` for one migration per dialect. Additive only.
  - Ids are `text` primary keys from `crypto.randomUUID()`; timestamps are ISO `text`. Enum columns are plain `text` enforced by Zod constants in `src/types/schemas/monitoring.ts`, with no check constraints.
  - Every table has `project_id` FK `ON DELETE CASCADE` or hangs off a parent that does.
  - On rebase, drop and regenerate your migration.
- **Server**:
  - Layering is server function → service → repository: `createServerFn` → `.middleware(requireProjectContext)` (project) or `requireAuthenticatedContext` (organization) → Zod validator → one service call.
  - GET for reads, POST for writes.
  - Every query filters on `project_id`; organization views join `projects.organization_id` to the active organization.
  - At most 100 bound parameters per D1 statement (chunk). Multi-statement writes go through `runBatch` (`src/db/runBatch.ts`).
- **Fetching**: direct fetches of user sites only through `validatePageUrl` and `fetchReadinessPage` (`src/server/lib/readiness/fetchPage.ts`), `fetchRobotsTxt` and `discoverSitemapEntries`. Never follow redirects automatically (`docs/maintainers/review-guidelines.md`, SSRF section).
- **Money**:
  - DataForSEO calls go only through `createDataforseoClient(customer)` with the system customer `{ userId: "system", userEmail: "system@openseo.so", organizationId, projectId }` (as in `scheduledRankChecks.ts`).
  - Hosted organizations without a paid plan are skipped with `plan_required`.
  - Record `credits_used` on `monitor_runs`.
  - A paid user-triggered call takes `maxCostCredits` and refuses with `ESTIMATE_STALE` when the recomputed estimate is higher.
  - Agents trigger no paid step.
- **Incidents**: never create or resolve from a measurement whose `data_quality` is not `complete` (FR-043, FR-053). Titles, descriptions and fixes come from fixed templates in `src/shared/monitoring/rules.ts`; page text, anchors and URLs are values, never template code.
- **MCP**: tools follow `src/server/mcp/tools/submit-indexnow-urls.ts` (`withMcpProjectAuth`, `mcpResponse`, `buildProjectMeta`, `outputSchema` as `z.looseObject` spreading `optionalMetaOutputSchema`). Register them in `registerOpenSeoTools` (`src/server/mcp/server.ts`). `output-schema-contract.test.ts` must pass.
- **UI**: `src/client/features/monitoring/`, existing components (`QueryState`, `EmptyState`, `PageHeader`, `NavTabs`, `ConfirmDialog`, `FormDialog`), Base UI composed with `render`, not `asChild`. All copy in English, like the rest of the app.
- **Before a PR**: run `pnpm types:check && pnpm lint && pnpm knip && pnpm format:check && pnpm test` and `pnpm ci:check`, then the `merge-ready` skill. PR descriptions use the `simple-issue-description` format.

---

## Phase 1: Setup

- [X] T001 (A1) Create the enums and Zod inputs of data-model.md in `src/types/schemas/monitoring.ts`:
  - `MONITOR_TYPES`, `MONITOR_FREQUENCIES`, `MONITOR_RUN_STATUSES`, `SKIP_REASONS`, `DATA_QUALITY`, `AREAS`, `SCOPE_TYPES`, `ASSET_TYPES`, `DOMAIN_MARKS`, `BACKLINK_CHANGE_KINDS`, `RULE_KINDS`, `COMPARISONS`, `OPERATORS`, `SEVERITIES`, `PRESETS`, `INCIDENT_STATUSES` (exactly `detected`, `acknowledged`, `in_progress`, `resolved`; muted is `muted_until > now`, not a status), `RESOLUTION_REASONS`, `INCIDENT_EVENT_KINDS`, `EVIDENCE_KINDS`, `NOTIFICATION_KINDS`, `SEVERITY_FILTERS`.
  - The allowed frequencies per monitor (FR-001): `rankings` daily|weekly; `indexation`, `rankings_priority`, `search_console`, `analytics` and `ssl` daily; `backlinks`, `performance` and `ai_visibility` weekly.
- [X] T002 [P] (A1) Create `src/shared/monitoring/` with empty `rules.ts`, `evaluate.ts`, `presets.ts`, `health.ts` and `cost.ts`. It is a pure module: no imports from `src/server` or `src/client`, no I/O, and `now` is always passed in.

---

## Phase 2: Foundational (blocking)

**Purpose**: the schema, pure rule engine, incident application, setup, scheduler and workflow that every monitor story plugs into.

**⚠️ No user story phase can start before this phase is done.**

### Schema (A1)

- [X] T003 (A1) Add the configuration tables to both schema files:
  - `monitoring_profiles`:
    - `project_id` text PK FK;
    - `enabled`;
    - `timezone` ("IANA name; default from the project or `UTC`");
    - `baseline_window_days` ("default 28");
    - `monthly_credit_limit` integer null ("null means no project limit");
    - `preset`;
    - `grace_until` null;
    - `previous_rank_interval` null;
    - `previous_ai_interval` null;
    - `enabled_by_user_id`, `created_at`, `updated_at`.
  - `monitor_schedules`: `id`, `project_id`, `monitor` (unique with `project_id`), `enabled`, `frequency`, `next_check_at` null, `last_success_at` null, `baseline_run_id` null, `last_skip_reason` null. Index `(enabled, next_check_at)`.
  - `monitored_assets`:
    - `id`, `project_id`, `type`;
    - `url` and `url_key` null, unique `(project_id, url_key)`;
    - `is_home`, `is_money_page`;
    - `rank_keyword_id` null FK `rank_tracking_keywords.id` ON DELETE CASCADE, unique `(project_id, rank_keyword_id)`;
    - `keyword_group`, `ai_prompt_group`, `competitor_domain` null;
    - `priority` integer ("1 (highest) to 3"), `created_at`.
  - `project_responsible_members`: `project_id`, `user_id`, `position`; PK `(project_id, user_id)`.
  - `monitoring_subscriptions`: `project_id`, `user_id`; PK both.
  - `monitoring_notification_preferences`: `organization_id`, `user_id` PK; `in_app` default `all`; `email` default `critical`; `weekly_digest` default false.
  - `threshold_rules`: `id`, `project_id`, `kind`, `area`, `severity`, `metric`, `scope_type`, `comparison`, `operator`, `window_days` null, `threshold_value` real, `minimum_sample` real null, `cooldown_hours`, `preset_value` real null, `enabled`, `muted_until` null, `updated_at`. Unique `(project_id, kind, severity)`.
- [X] T004 (A1) Add the measurement and backlink tables to both schema files:
  - `monitor_runs`:
    - `id`, `project_id`, `monitor`;
    - `trigger` (`scheduled`, `manual`, `rank_run`, `ai_run`);
    - `status`, `started_at`, `finished_at`, `error_message`;
    - `estimated_credits` null, `credits_used` default 0;
    - `source_run_id` null.
    - Index `(project_id, monitor, started_at)`.
  - `metric_snapshots`:
    - `id`, `project_id`, `run_id` FK CASCADE;
    - `metric`, `scope_type`, `scope_key`, `asset_id` FK SET NULL;
    - `collected_at`, `period_start`, `period_end`;
    - `value` real null ("null = no value"), `text_value` null;
    - `previous_value`, `sample_size`;
    - `source`, `data_quality`.
    - Index `(project_id, metric, scope_key, collected_at)`.
  - `monitored_backlink_domains`:
    - `id`, `project_id`, `domain` (unique with project);
    - `mark` null, `rank`, `backlinks_count`, `spam_score`;
    - `provider_first_seen`, `first_seen_run_id`, `last_seen_run_id`, `lost_run_id` null.
  - `monitored_backlinks`:
    - `id`, `project_id`, `domain_id` FK CASCADE;
    - `source_url`, `target_url` (unique `(project_id, source_url, target_url)`);
    - `anchor`, `dofollow`, `is_broken`, `spam_score`;
    - `provider_first_seen`, `provider_last_seen`;
    - `first_seen_run_id`, `last_seen_run_id`, `lost_run_id` null;
    - `in_sample`.
  - `backlink_changes`: `id`, `project_id`, `run_id` FK CASCADE, `kind`, `domain_id`, `backlink_id` null, `old_value`, `new_value`, `detected_at`. Indexes `(project_id, detected_at)` and `(project_id, kind)`.
- [X] T005 (A1) Add the incident, notification and score tables to both schema files:
  - `alert_incidents`:
    - Columns: all those in data-model.md, including `incident_key`, `rule_id` FK SET NULL, `asset_id` FK SET NULL, `action_id` FK `growth_actions.id` SET NULL, `last_run_id` FK SET NULL, `muted_until`, `notified_severity` and `resolution_reason`.
    - **Partial unique index `(project_id, incident_key) WHERE status <> 'resolved'`** in both dialects.
    - Further indexes: `(project_id, status, severity)`, `(assignee_user_id, status)` and `(project_id, incident_key, resolved_at)`.
  - `incident_evidence`: `id`, `incident_id` FK CASCADE, `kind`, `label`, `value_text`, `href` null, `backlink_change_id` FK SET NULL, `observed_at`.
  - `incident_events`: `id`, `incident_id` FK CASCADE, `kind`, `actor_user_id` null ("null = system"), `from_value`, `to_value`, `created_at`.
  - `monitoring_notifications`: `id`, `organization_id`, `project_id` FK, `user_id`, `kind`, `run_id` null, `created_at`, `read_at` null, `emailed_at` null. Unique `(user_id, run_id, kind)`.
  - `monitoring_notification_incidents`: PK `(notification_id, incident_id)`, both FK CASCADE.
  - `monitoring_health_scores`: PK `(project_id, day)`; `score`; `technical`, `rankings`, `traffic`, `backlinks`, `performance`, `ai_visibility` integer null ("null = area not covered"); `cap_incident_id` null.
- [X] T006 (A1) Register every new table in `src/db/schema.ts`, `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and `src/db/schema-parity.test.ts`. Run `pnpm db:generate` (expect `drizzle/sqlite/0108_*.sql` and `drizzle/pg/0086_*.sql`). Extend `src/db/projectDeletion.test.ts` so deleting a project removes rows from every new table.

### Pure rule engine (A1)

- [X] T007 [P] (A1) In `src/shared/monitoring/rules.ts`, define every kind in the contracts/rules.md table. For each kind, record:
  - `area`, `metric`, `scopeType`, `comparison`, `operator`;
  - whether it is a system rule (`source_disconnected`, `credit_limit_reached`: always on, not editable);
  - a title template, for example "Lost link from {domain} (marked important)" or "{n} referring domains lost in {days} days";
  - a fixed suggested-fix text;
  - the action type mapping of research.md R15: technical→`technical`, rankings→`optimize`, backlinks→`outreach`, traffic→`other`, ai_visibility→`facts`.
- [X] T008 [P] (A1) In `src/shared/monitoring/presets.ts`, define the five presets with exactly the values of the contracts/rules.md preset table.
  - Cooldowns: 168 h for traffic and backlinks, 72 h for rankings, 24 h for technical.
  - Windows: 7 days for traffic, 7 days for `backlink_domains_lost_count`, `backlink_important_lost_count` and `backlink_page_dofollow_lost`, 30 days for `backlink_domains_lost_share`.
  - Include both backlink count rules: `backlink_domains_lost_count` (any non-excluded domain; critical 4, or 3 for `local_business`) and `backlink_important_lost_count` (important domains; critical 3).
  - Quality-domain rank constant: `QUALITY_DOMAIN_RANK = 30` (0–100 scale; 300 on DataForSEO's 0–1000).
  - `buildPresetRules(preset)` returns one row per kind and severity, with `preset_value = threshold_value`.
  - `perf_threshold` expands to three rules per severity with `metric` set to `lcp_ms`, `inp_ms` or `cls`.
- [X] T009 (A1) In `src/shared/monitoring/evaluate.ts`, implement `evaluate(input) → Finding[]` with the input and `Finding` shapes of contracts/rules.md, one evaluator per kind.
  - Return no finding for a scope when its current measurement is not `complete`, the minimum sample is not met, no comparison exists yet, or a rank not-found reading is not yet confirmed by a second successful reading.
  - Return `fires: false` only when the data is complete and the condition is not met.
  - Drop excluded domains before backlink evaluators.
  - Every finding carries at least one evidence item and the comparison basis (SC-007).
- [X] T010 (A1) Write fixture tests in `src/shared/monitoring/evaluate.test.ts`, one per invariant:
  - `page_noindex` fires on a meta or header `noindex`;
  - `rank_band_exit` 3→12 fires critical;
  - a failed or partial reading yields no finding;
  - an unconfirmed not-found yields no finding;
  - `gsc_clicks_drop_pct` 400→260 fires and 60→30 below the minimum sample yields no finding;
  - a `backlink_domain_lost_marked` important domain fires and an excluded one does not;
  - `backlink_domains_lost_count` 4 losses of unmarked domains in 7 days yields one finding (US2 scenario 5), and `backlink_important_lost_count` 3 important domains in 7 days yields one;
  - `ai_visibility_drop_points` needs two runs;
  - every kind's firing fixture has evidence ≥ 1.
- [X] T011 [P] (A1) In `src/shared/monitoring/health.ts`, implement `computeHealth(openIncidentsByArea, coveredAreas, capIncident?)`:
  - Area score: `max(0, 100 − 35 × critical − 10 × warning)`, counting muted incidents.
  - Weights: technical 25, rankings 20, traffic 20, backlinks 15, performance 10, ai_visibility 10. Uncovered areas are omitted and the remaining weights renormalized.
  - Cap at 59 while a home or money-page critical incident is open.
  - `HEALTH_BANDS`: 0–49 poor, 50–59 needs attention, 60–79 good, 80–100 very good.
  - Add one test file, `health.test.ts`, with three cases: weights, renormalization and cap.
- [X] T012 [P] (A1) In `src/shared/monitoring/cost.ts`, implement the monthly estimate per monitor:
  - **rankings**: only the extra checks, using `estimateScheduledRankCheckCredits` from `src/shared/rank-tracking.ts` for the daily subset run of the priority keywords, plus the interval-raise difference.
  - **backlinks**: `BACKLINKS_TASK_USD × calls + BACKLINKS_ROW_USD × rows`, from given counts, × 4.35 runs a month.
  - **performance**: `LIGHTHOUSE_LIVE_USD × pages × 4.35`.
  - **ai_visibility**: the difference between the tracker's current and raised schedule.
  - **Free monitors**: 0.
  - Return both USD and credits through `creditsForProviderUsd` (`src/shared/billing.ts`).

### Incident application and repositories (A2)

- [X] T013 (A2) Create `src/server/features/monitoring/repositories/MonitoringRepository.ts`: profile, schedules, assets, responsible members, rules, runs and snapshots, all scoped by `projectId`. Include:
  - `getDueSchedules(now, limit)`;
  - `claimSchedule(id, expectedNextCheckAt, newNextCheckAt)` as a compare-and-set returning a boolean (pattern: `claimDueConfig` in `RankTrackingRepository.ts`);
  - `latestCompleteSnapshots(projectId, metric, scopeKeys, before?)`;
  - `comparisonSnapshots(...)` for previous period, baseline window and previous snapshot;
  - `creditsUsedThisMonth(projectId, now)` (sum of `credits_used` over the current UTC month).
- [X] T014 [P] (A2) Create `src/server/features/monitoring/repositories/IncidentRepository.ts`:
  - `findOpenByKey`;
  - `findReopenableByKey(projectId, key, since)`;
  - `insertIncident`, `updateIncident`;
  - `replaceEvidence` (at most 50 rows);
  - `appendEvent`;
  - `listIncidents(filters, cursor)` across projects of one organization;
  - `getIncident(projectId, id)`.
- [X] T015 (A2) Create `src/server/features/monitoring/services/IncidentService.ts` with `applyFindings({ projectId, runId, findings, rules, profile })`, implementing the four cases of contracts/rules.md "Incident application" in one `runBatch` per run:
  - Update an open incident, escalating only when severity rises.
  - Reopen a resolved incident within `cooldown_hours`.
  - Insert a new incident with the first responsible member as assignee, and `detected` plus `assigned` events.
  - Resolve with `recovered` and `resolved_value`.
  - When both severities fire for a scope, apply only the critical finding.
  - Skip everything for the baseline run and before `grace_until`.
  - Return the queued notification intents `{ kind, incidentId, severity }`, skipping muted incidents and muted rules.
  - Treat a unique-index conflict on insert as "already open" and fall back to an update.
- [X] T016 (A2) Write service tests in `src/server/features/monitoring/services/IncidentService.test.ts` (with `createTestDb`):
  - seven identical firing runs give one incident and one notification intent (SC-004);
  - a clear run resolves the incident and returns a recovery intent (SC-005);
  - firing again within the cooldown reopens the same id;
  - a partial measurement neither creates nor resolves;
  - warning then critical escalates once;
  - a muted incident updates without an intent.

### Setup, cost and scheduling (A2)

- [X] T017 (A2) Create `src/server/features/monitoring/services/MonitoringCostService.ts` with `estimate(projectId, draft)`. It reads the live counts (tracked keywords, last backlink run row counts or `/backlinks/summary/live` counts before the first run, priority page count, AI tracker schedule), calls `src/shared/monitoring/cost.ts`, and returns the `estimateMonitoringCost` output of contracts/interfaces.md, including `exceedsLimit`. In self-host (`!isHostedServerAuthMode()`) it reports USD only.
- [X] T018 (A2) Create `src/server/features/monitoring/services/MonitoringSetupService.ts` with `getSetup` and `saveSetup`.
  - **`getSetup` suggestions** (FR-012): top landing pages by Search Console clicks over the last 28 final days (falling back to GA4 organic sessions, then to none), and the top Rank Tracker keywords ordered by current position (positions 1–20 first), then search volume. At most 10 of each, excluding assets already chosen.
  - **`saveSetup`**:
    - Recompute the estimate. Refuse with `ESTIMATE_STALE` when it differs from `estimateSeen.totalMonthlyCredits`, and with `PROJECT_LIMIT_EXCEEDED` when it is above `monthlyCreditLimit`.
    - On first enable, create the home page asset, the preset rules (`buildPresetRules`) and one `monitor_schedules` row per monitor with `next_check_at = now`.
    - Set `grace_until = null`.
    - On re-enable or rule edits, keep the baseline.
    - Validate `responsibleUserIds` against `listAssignableMembers` (`src/server/features/growth-actions/services/assignees.ts`), requiring at least one, default the enabling user.
  - **`saveAssets`**:
    - Validate page URLs with `validatePageUrl` and same-site.
    - Keyword ids must belong to the project's Rank Tracker; untracked keywords go through the existing add-keywords service first (FR-005a).
    - Removing an asset resolves its open incidents with `asset_removed` and no notification.
  - **`saveRule`**:
    - Edit `threshold_value`, `minimum_sample`, `cooldown_hours`, `enabled` or `muted_until`, or reset to the preset value.
    - Refuse edits to system rules.
    - Disabling or deleting a rule resolves its open incidents with `rule_removed` and no notification.
  - **`saveDomainMarks`**.
  - Add the `AppError` codes `ESTIMATE_STALE`, `PROJECT_LIMIT_EXCEEDED`, `MONITOR_SOURCE_UNAVAILABLE` and `INVALID_ASSIGNEE` in `src/server/lib/errors.ts`.
- [X] T019 (A2) Create `src/server/features/monitoring/services/scheduledMonitoring.ts` with `runScheduledMonitoring(env)`. Per tick:
  - Take up to 50 due enabled schedules of enabled profiles on non-archived projects, oldest first.
  - Claim each by compare-and-set and advance `next_check_at` by the frequency, aligned to 03:00 in the profile time zone.
  - Skip paid monitors with `plan_required` (hosted orgs without a paid plan), `project_limit` (`creditsUsedThisMonth + estimate > monthly_credit_limit`) or `no_assets`, recording `last_skip_reason`.
  - **No partial charges**: in hosted mode, before starting a paid run, hold the run's `estimated_credits` for the whole run with `holdCredits` from `src/server/billing/subscription.ts`, passing a `ttlMs` that covers the run, the way the site audit holds credits for a whole crawl. Release or settle it at the end of the run (`finalizeHold`). If the hold is refused, skip the run with `insufficient_credits` and make no provider call.
  - The `credit_limit_reached` system finding is applied through `IncidentService` for both `project_limit` and `insufficient_credits`.
  - `rankings_priority` schedules call `startPriorityRun(projectId)`, added in T038; until PR B3 lands they are skipped.
  - Insert a `monitor_runs` row (`status = running`, `trigger = scheduled`, `estimated_credits`).
  - Start `MONITOR_RUN_WORKFLOW` with `{ runId }`.
  - `rankings` and `ai_visibility` schedules start no workflow: rankings uses the Rank Tracker (Phase 6) and AI Visibility its tracker (Phase 12).
- [X] T020 (A2) Wire `runScheduledMonitoring(env)` into the `*/5` branch `Promise.allSettled` list in `src/server.ts`, wrapped in `withPgClient` like its neighbours.
- [X] T021 (A2) Create `src/server/workflows/MonitorRunWorkflow.ts`:
  - Steps `collect` → `validate` → `store` → `evaluate` → `notify`, each idempotent by `runId`.
  - `collect` dispatches to a collector registry keyed by monitor type, empty in this PR. Collectors return `{ snapshots, backlinkChanges?, quality, creditsUsed }`.
  - `validate` sets the run status (`complete`, `partial` or `failed`) and each snapshot's `data_quality`.
  - `store` inserts snapshots in chunks.
  - `evaluate` loads rules and comparison data, calls `evaluate()`, then `IncidentService.applyFindings`.
  - On the first complete run, set `baseline_run_id` and `last_success_at` on the schedule.
  - `notify` calls `sendMonitoringNotifications(runId)` (a no-op stub until Phase 8).
  - Put the `store` → `evaluate` → baseline and `last_success_at` update → `notify` sequence in `src/server/features/monitoring/services/evaluateRun.ts` as `evaluateRun({ runId, snapshots, backlinkChanges?, quality })`. The workflow steps call its parts, and the tracker hooks (T038, T067) call it whole, so every monitor gets the same baseline gate, staleness tracking and notifications.
  - Failed collectors retry with the workflow's bounded retries and, once exhausted, mark the run `failed` with `error_message`. No snapshots are written for a failed run (FR-004).
- [X] T022 (A2) Bind the workflow:
  - Export `MonitorRunWorkflow` from `src/server.ts`.
  - Add `{ name: "monitor-run-workflow", binding: "MONITOR_RUN_WORKFLOW", class_name: "MonitorRunWorkflow" }` to `wrangler.jsonc` and `wrangler.standalone.json`.
  - Add `{ name: "MONITOR_RUN_WORKFLOW", className: "MonitorRunWorkflow" }` to `workflows` in `everyapp.config.ts`.
  - Add the binding to the `Env` type.
- [X] T023 (A2) Write a service test, `src/server/features/monitoring/services/scheduledMonitoring.test.ts`: a second immediate tick claims nothing, a schedule over the project limit is skipped with `project_limit`, a hosted org without a paid plan is skipped with `plan_required`, and a refused credit hold skips the run with `insufficient_credits` without calling the provider.

**Checkpoint**: monitoring can be enabled, schedules run, and any collector added later produces measurements and deduplicated incidents.

---

## Phase 3: User Story 1 – Turn on monitoring for a client project (Priority: P1) 🎯 MVP

**Goal**: an agency member enables monitoring with a preset, responsible members, priority pages and keywords, seeing the monthly cost first. The first run is the baseline.

**Independent Test**: enable monitoring on a project with tracked keywords and a connected GSC property. The cost appears before Confirm is enabled, a limit below the total blocks saving, and the first run shows "baseline collected" with no incidents (quickstart 1–2).

- [X] T024 [US1] (A2) Create in `src/serverFunctions/monitoring.ts`: `getMonitoringSetup`, `estimateMonitoringCost`, `saveMonitoringSetup`, `saveMonitoredAssets`, `saveBacklinkDomainMarks`, `saveThresholdRule` and `runMonitorNow`, with the inputs and outputs of contracts/interfaces.md. `runMonitorNow` takes `maxCostCredits`, refuses with `ESTIMATE_STALE` when the estimate is higher, and inserts a `manual` run.
- [X] T025 [US1] (A2) Add the route `src/routes/_app/p/$projectId/monitoring.tsx` with tabs Overview, Alerts, Backlink changes and Settings (`NavTabs`). Overview and Alerts show `EmptyState` until their phases land. Add a "Monitoring" entry to the project navigation in `src/client/components/Sidebar.tsx`.
- [X] T026 [US1] (A2) Create `src/client/features/monitoring/setup/SetupWizard.tsx` as a TanStack Form flow with these steps:
  - Monitors and frequencies, with unavailable sources linking to the Search Console and Analytics connect pages (US1-5).
  - Responsible members, with the enabling user preselected.
  - Preset.
  - Priority pages (with the FR-012 suggestions, the home page fixed on, and a money-page toggle) and priority keywords from the Rank Tracker.
  - A statement that enabling raises the Rank Tracker and AI tracker schedules to at least weekly, and restores them on disable.
- [X] T027 [US1] (A2) Create `src/client/features/monitoring/setup/CostPreview.tsx`:
  - Per-monitor and total monthly credits (USD in self-host), refetched on every draft change.
  - Confirm stays disabled until the current draft's estimate has loaded, and `estimateSeen` is sent with save.
  - Show `PROJECT_LIMIT_EXCEEDED` with the monitors to reduce (US1-2).
- [X] T028 [P] [US1] (A2) Create `src/client/features/monitoring/settings/RuleEditor.tsx`: rules grouped by area, an "edited" badge when `threshold_value ≠ preset_value`, reset to preset, enable toggle (re-enabling a disabled preset rule is how a rule is "added"; no custom rule kinds, FR-042) and rule mute until a date. System rules are read-only.
- [X] T029 [P] [US1] (A2) Create `src/client/features/monitoring/settings/MonitorStatusList.tsx`: per monitor, its frequency, last success, next check, "baseline collected" after the first complete run, the skip reason in plain words, and a "Run now" button that shows the cost first for paid monitors.

**Checkpoint**: US1 is shippable on its own; incidents start appearing as each monitor phase lands.

---

## Phase 4: User Story 2 – Lost backlink or referring domain alerts (Priority: P1)

**Goal**: weekly backlink diffs classified per research.md R4, domain marks, and incidents for marked or bulk losses.

**Independent Test**: a baseline run, then a run where a domain marked important is gone, gives `lost_link` and `lost_domain` changes and one critical incident with link evidence. A link that only leaves the 20-per-domain sample is not lost (quickstart 3–4).

- [X] T030 [US2] (B4) Create `src/server/features/monitoring/repositories/BacklinkStateRepository.ts`:
  - `upsertDomains`, `markDomainsLost(runId, domainIds)`;
  - `upsertLinks`, `markLinksLost`, `setOutOfSample`;
  - `insertChanges`, `listChanges(filters, cursor)`;
  - `getMarks(projectId)`.
  - Chunk every write for the 100-parameter limit.
- [X] T031 [US2] (B4) Create `src/server/features/monitoring/services/collectors/backlinks.ts`:
  1. Page `fetchReferringDomains` (`src/server/lib/dataforseo/backlinks.ts`) for the full domain list.
  2. Call `fetchBacklinksRows` with `status: "live"`, ordered dofollow first with money-page targets first, keeping at most 20 links per domain and at most 20,000 rows per run.
  3. Fetch all links for domains marked watched or important with a `domain_from` filter, uncapped.
  4. Call `status: "lost"` filtered to `lost_date >` the previous run's start.
  5. Diff against the stored state:
     - `new_link`, `new_domain`, `anchor_changed`, `target_changed`, `follow_changed`, `broken` (from `is_broken`);
     - `lost_link` only when the provider reports it lost or its domain is lost (FR-030a); a stored link missing from the live sample becomes `in_sample = false`;
     - `lost_domain` when the domain is missing from a complete referring-domain list;
     - one `spam_spike` row when new links with `backlink_spam_score ≥ 40` exceed the rule threshold.
  6. Return snapshots `referring_domains`, `backlinks_live_in_sample`, per priority page `page_links` and `page_dofollow_links`.
  7. Mark the run `partial` for link-level rules when the row cap was hit.
  8. Record `credits_used` from metering.
  9. On the first run, store the state and changes of kind `new_*` only as the baseline, so no incident is created.
- [X] T032 [US2] (B4) Register the backlinks collector in the `MonitorRunWorkflow` registry. Feed `backlinkChanges` to the backlink evaluators (`backlink_domain_lost_marked`, `backlink_domains_lost_count`, `backlink_important_lost_count`, `backlink_domains_lost_share`, `backlink_page_dofollow_lost`, `backlink_page_links_drop_pct`, `backlink_spam_spike`), and attach `backlink_change` evidence rows with `backlink_change_id`.
- [X] T033 [US2] (B4) Write a service test, `src/server/features/monitoring/services/collectors/backlinks.test.ts`, with a stubbed DataForSEO client:
  - a lost watched domain gives the two changes and one critical incident, and a lost important domain one warning incident (SC-001);
  - an out-of-sample link gives no `lost_link`;
  - an excluded domain loss gives a change and no incident.
- [X] T034 [US2] (B4) Add `listBacklinkChanges` to `src/serverFunctions/monitoring.ts`. Create `src/client/features/monitoring/backlinks/BacklinkChangesTable.tsx` with filters by kind, domain, target page and date (FR-032), and an inline domain mark menu (watched, important, excluded, none) using `saveBacklinkDomainMarks`. Mount it in the Backlink changes tab.

---

## Phase 5: User Story 3 – Priority page indexation alerts (Priority: P1)

**Goal**: daily direct checks of priority pages, a stable sitemap sample, robots.txt and the sitemap.

**Independent Test**: add `noindex` to a priority page and run indexation: one critical incident with the directive evidence. A single timeout that recovers on retry gives no incident (quickstart 5–6).

- [X] T035 [US3] (B1) Create `src/server/features/monitoring/services/collectors/indexation.ts`:
  - **Page set**: the priority pages plus up to 100 sitemap URLs from `discoverSitemapEntries`, chosen by a stable hash of the URL so the same URLs are checked every day.
  - **Batches**: 25 pages per workflow step through `fetchReadinessPage`. Read the robots meta and canonical with `analyzeHtml` and `X-Robots-Tag` from the response.
  - **Retries**: retry a network failure or timeout once in the next batch; if it fails again, store that page with `data_quality = failed`, never as a 5xx.
  - **robots.txt**: `fetchRobotsTxt` + `parseRobotsTxt`, checking priority pages and `/` for `Googlebot` and `*`.
  - **Snapshots**: per page `http_status`, `noindex` (text_value: the directive and its source, meta or header), `canonical_target`, `robots_blocked`, and `final_host` for the home page; project-level `indexable_pages`, `server_error_share` and `sitemap_urls`.
  - **Credits**: none.
- [X] T036 [US3] (B1) Register the indexation collector. Make sure the technical evaluators (`page_noindex`, `canonical_changed`, `robots_blocks_key_page`, `indexable_drop_pct`, `server_error_key_page`, `server_error_share`, `home_redirect_host`, `sitemap_drop_pct`) produce `http_response`, `directive`, `canonical` and `robots_rule` evidence.
- [X] T037 [US3] (B1) Write a service test, `src/server/features/monitoring/services/collectors/indexation.test.ts`, with a stubbed fetch: a `noindex` priority page gives a critical incident (SC-002), and a timeout then success gives no incident.

---

## Phase 6: User Story 4 – Ranking drops without noise (Priority: P1)

**Goal**: evaluate Rank Tracker runs, check priority keywords daily through subset runs, and raise and restore the tracker interval (research.md R3).

**Independent Test**: position 4 then 12 gives a critical incident; a failed reading gives none (quickstart 7).

- [X] T038 [US4] (B3) Create `src/server/features/monitoring/services/rankingsMonitor.ts`:
  - **`onRankRunCompleted(runId)`**:
    - No-op unless the project's profile is enabled.
    - Create a `monitor_runs` row with `trigger = rank_run` and `source_run_id`.
    - Write `position` snapshots from that run's `rank_snapshots`, per rank keyword. A keyword without a snapshot row is skipped.
    - Write the project snapshots `top3_keywords`, `top10_keywords` and `top20_keywords`.
    - Set quality `partial` when `keywords_checked < keywords_total`.
    - Call `evaluateRun` (T021) with the snapshots. That stores them, sets `baseline_run_id` on the `rankings` schedule when this is the first complete run since enabling (no incidents from it), updates `last_success_at`, applies findings and calls `sendMonitoringNotifications`, so ranking incidents notify like any other (FR-060, US4 scenario 5).
  - **`startPriorityRun(projectId)`**: called for due `rankings_priority` schedules from `runScheduledMonitoring`. It calls `beginRankCheckRun({ trigger: "scheduled", keywordIds })` with the priority keyword ids not already checked today by a full run (FR-005).
- [X] T039 [US4] (B3) Call `onRankRunCompleted(runId)` from the final step of `src/server/workflows/RankCheckWorkflow.ts` after the run is marked complete. Errors must be logged and must not fail the rank run.
- [X] T040 [US4] (B3) In `MonitoringSetupService`:
  - **On enable or frequency change**: when the rankings monitor is enabled, store the original `rank_tracking_configs.schedule_interval` in `monitoring_profiles.previous_rank_interval` (only if not already stored), then raise the tracker to the monitor's frequency: `weekly` raises `monthly` or `manual` to `weekly`; `daily` raises anything slower to `daily`. Switching from daily back to weekly lowers the tracker to `max(weekly, previous_rank_interval)`. With `daily`, `rankings_priority` subset runs are not started.
  - **On disable**: restore the stored interval and clear the column (FR-005a).
- [X] T041 [US4] (B3) Write a service test, `src/server/features/monitoring/services/rankingsMonitor.test.ts`:
  - 4→12 gives one critical `rank_band_exit` incident (SC-003);
  - a keyword missing from the run gives no incident;
  - a first not-found gives no incident and a second consecutive not-found does;
  - disable restores the previous interval;
  - rankings set to daily raises a weekly tracker to daily and starts no priority subset run.
- [X] T042 [P] [US4] (B3) Add a "Priority keywords" picker to `SetupWizard.tsx`, sourced from Rank Tracker keywords, with "Add new keyword" calling the existing add flow, and the cost line from `estimateMonitoringCost`.

---

## Phase 7: User Story 5 – Search Console drops on complete data only (Priority: P1)

**Goal**: daily GSC comparison on final data with minimum volume.

**Independent Test**: a 35% drop on 400 baseline clicks gives a critical incident; a drop confined to non-final days gives none (quickstart 8).

- [X] T043 [US5] (B2) Create `src/server/features/monitoring/services/collectors/searchConsole.ts`:
  - Query `createGscClient(...).querySearchAnalytics` with dimension `date` and `dataState: "final"`.
  - **Windows**: current = the 7 most recent returned days, previous = the 7 before, baseline = the 28 before current.
  - **Snapshots**: `organic_clicks`, `impressions`, `ctr`, `average_position`, with `period_start` and `period_end`, `previous_value` and `sample_size` = comparison clicks.
  - **Quality**: `partial` when a window has fewer than 7 final days.
  - **Errors**: on `isExpectedGrantFailure` or `GscNotConnectedError` (`src/server/lib/gscErrors.ts`), mark the run `skipped` with `source_disconnected`, apply a `source_disconnected` finding, and leave other open GSC incidents untouched.
- [X] T044 [US5] (B2) Register the collector. Show "volume too low to alert" through a `lowVolume` flag computed when the minimum sample is not met (used later by the dashboard).
- [X] T045 [US5] (B2) Write a service test, `src/server/features/monitoring/services/collectors/searchConsole.test.ts`: 400→260 fires critical, under 7 final days gives no incident (SC-006), and a revoked grant gives `source_disconnected` without resolving the open clicks incident.

---

## Phase 8: User Story 6 – Work an incident: assign, act, mute, resolve (Priority: P1)

**Goal**: alert center, incident detail, assignment, mute, Action from incident, in-app notifications and agent tools.

**Independent Test**: one incident, assign it, create an Action, re-run the failing check twice: one incident, one notification, the Action links back, and recovery closes it. A second organization sees nothing (quickstart 9–15, 17).

- [X] T046 [US6] (C1) Extend `IncidentService` with:
  - **`updateIncident`**:
    - Status changes: `detected` → `acknowledged` → `in_progress`, or a manual close (`resolved`/`manual`).
    - `assigneeUserId`, validated with `listAssignableMembers`, otherwise `INVALID_ASSIGNEE`.
    - `mutedUntil`.
    - Each change appends an `incident_events` row with `actor_user_id`.
  - **`createActionFromIncident`**: `createAction` with `type` from the rule area mapping, source kind `monitoring_incident`, `dedupeKey = monitoring_incident:<id>`, title, affected items, suggested fix as description, and the assignee. Then set `action_id`, set status `in_progress`, and append `action_created`. Completing the Action does not resolve the incident.
- [X] T047 [US6] (C1) Add `monitoring_incident` to `GROWTH_ACTION_SOURCE_KINDS` in `src/types/schemas/growthActions.ts`. Extend `createAction` in `src/server/features/growth-actions/services/editActions.ts` to accept optional `evidence[]` and insert `growth_action_evidence` rows (`metric` and `link` kinds) in the same batch.
- [X] T048 [US6] (C1) Create `src/server/features/monitoring/repositories/NotificationRepository.ts` and `src/server/features/monitoring/services/notifications.ts` with `sendMonitoringNotifications(runId)`, replacing the stub:
  - **Recipients**: the project's responsible members, plus the incident assignee, plus `monitoring_subscriptions`, filtered per user by `monitoring_notification_preferences.in_app`.
  - **Grouping**: one `monitoring_notifications` row per user, run and kind, inserted with on-conflict-do-nothing on `(user_id, run_id, kind)`, with links in `monitoring_notification_incidents`.
  - **Assignment**: also sends `incident_assigned` from `updateIncident`.
  - Update `notified_severity` on each incident.
- [X] T049 [US6] (C1) Add `MonitoringSetupService.onMemberRemoved(organizationId, userId)` in `src/server/features/monitoring/services/MonitoringSetupService.ts`:
  - Delete the member's responsible-member and subscription rows, and unassign their open incidents.
  - Raise an in-app `system` notification to the remaining org owner and admins for projects left without responsible members.
  - Call it in `src/lib/auth.ts` next to the two existing `GoogleAccountService.disconnectMember` calls: the organization hook `beforeRemoveMember` (an admin removes a member) and the `ctx.path === "/organization/leave"` branch (a member leaves).
  - Modes without member rows (no login, Cloudflare Access, Every App) have nobody to leave. As a read-time safety net there, `notifications.ts` drops recipients and default assignees that `listAssignableMembers` no longer returns, the same pattern as `connectorIsMember` in `src/server/features/google/connectorIsMember.ts`.
- [X] T050 [US6] (C1) Add to `src/serverFunctions/monitoring.ts`: `listIncidents` (organization scope; `assignee` accepts `me`/`none`), `getIncident`, `updateIncident`, `createActionFromIncident`, `listMonitoringNotifications`, `markNotificationsRead`, `getNotificationPreferences` and `saveNotificationPreferences` (contracts/interfaces.md).
- [X] T051 [US6] (C1) Write isolation and flow tests in `src/server/features/monitoring/services/incidentFlow.test.ts`:
  - org B gets `NOT_FOUND`/`FORBIDDEN` for org A's incident through `getIncident`, `updateIncident` and `createActionFromIncident`, and `listIncidents` and notifications never include org A rows (SC-009);
  - a second `createActionFromIncident` returns `alreadyExists`;
  - an assignee outside the org is refused.
- [X] T052 [US6] (C1) Add the route `src/routes/_app/monitoring_.alerts.tsx` (alert center), with filters in Zod-validated search params for project, severity, area, status, date range and assignee (including "Assigned to me"). Create `src/client/features/monitoring/alerts/AlertFilters.tsx` and `IncidentList.tsx`. Mount the same list, filtered to the project, in the project Alerts tab.
- [X] T053 [US6] (C1) Create `src/client/features/monitoring/alerts/IncidentSheet.tsx`, showing:
  - what changed, first and last seen, current vs comparison value and delta, the comparison basis with dates, the source;
  - the evidence list (links through `SafeExternalLink`), the suggested fix, and the event history;
  - an assignee select, status buttons, a mute-until date picker, and a "Create action" button that opens the created Action.
- [X] T054 [P] [US6] (C1) Create `src/client/features/monitoring/NotificationBell.tsx` in the app header (`src/client/layout/AppShell.tsx`): unread count, list with links to incidents, mark read. Add a "Monitoring notifications" section to the user settings with the in-app and email severity filters and project opt-ins (email is disabled with a note when `emailAvailable` is false).
- [X] T055 [US6] (C2) Create `src/server/mcp/tools/monitoring-tools.ts` with `get_monitoring_summary`, `list_monitoring_incidents`, `get_monitoring_incident`, `get_backlink_changes`, `update_monitoring_incident` and `create_action_from_incident` (inputs and outputs in contracts/interfaces.md).
  - Read-only annotations on the four readers. `limit` ≤ 50 for incidents and ≤ 100 for changes.
  - No tool enables monitoring or edits configuration (FR-096).
  - Register them in `registerOpenSeoTools` (`src/server/mcp/server.ts`). Add the readers, and the writers with approval, to `src/server/features/sam/samChatTools.ts`.
- [X] T056 [US6] (C2) Bump the plugin patch version once relative to `origin/main` (1.0.52 at planning time) in `plugins/openseo/.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `.cursor-plugin/plugin.json`. Add the new tools to the MCP isolation e2e (`tests/playwright.mcp-isolation.config.ts` suite).

**Checkpoint**: the P1 slice (US1–US6) is complete: these are the acceptance criteria of spec section 11.

---

## Phase 9: User Story 7 – One client's SEO health at a glance (Priority: P2)

**Goal**: the project dashboard with health score, area sections, freshness, active incidents, history and next steps.

**Independent Test**: a project with two runs shows a value, comparison, freshness and incident link per enabled area; a home-page critical incident caps the score at 59 (quickstart 16).

- [X] T057 [US7] (D2) Create `src/server/features/monitoring/services/healthScore.ts`. After each evaluate step and each incident status change, compute `computeHealth` from open incidents by area (muted included) and covered areas (enabled monitors with a connected source), and upsert `monitoring_health_scores` for today in the profile time zone with `cap_incident_id`.
- [X] T058 [US7] (D2) Create `src/server/features/monitoring/services/dashboards.ts` with `getProjectDashboard`:
  - health and band;
  - per-area key metrics `{ metric, value, previous, deltaPct, freshness, stale (last success older than 2× the interval), lowVolume }`;
  - the top 20 active incidents;
  - recent changes: the latest backlink changes and incident events;
  - recommended next steps: the suggested fixes of open incidents and open linked Actions.

  Add `getProjectMonitoringDashboard` to `src/serverFunctions/monitoring.ts`.
- [X] T059 [US7] (D2) Create `src/client/features/monitoring/dashboard/HealthScoreCard.tsx` (score, band, area breakdown, cap reason linking to the incident) and `AreaSection.tsx` (metrics, comparison, freshness or stale badge, "volume too low to alert", link to filtered alerts, "not connected" or "disabled" states). Mount them in the Overview tab.

---

## Phase 10: User Story 8 – Agency dashboard (Priority: P2)

**Goal**: one view across the organization's monitored projects.

**Independent Test**: three projects, one critical and one stale, rank and flag correctly; no project from another organization appears.

- [X] T060 [US8] (D3) Add `getAgencyDashboard(organizationId, sort)` to `dashboards.ts`: one aggregate query per measure (open incidents by severity, latest health score, stale schedules, lost domains in 7 days, rank-drop incidents in 7 days, `credits_used` this month, projected credits from the stored estimates) joined on `projects.organization_id`, plus `recentlyResolved` (the last 10). Add `getAgencyMonitoringDashboard` to `src/serverFunctions/monitoring.ts`.
- [X] T061 [US8] (D3) Add the route `src/routes/_app/monitoring.tsx` and `src/client/features/monitoring/agency/AgencyTable.tsx`: sortable by critical incidents, health score and largest drop, with a "No fresh measurement" group, per-project and total credits (used and projected), and row links to the project dashboard. Add a "Monitoring" entry to the organization-level navigation.
- [X] T062 [US8] (D3) Extend `incidentFlow.test.ts` with one case: the agency dashboard for org B contains no org A project.

---

## Phase 11: User Story 9 – Analytics monitoring and email (Priority: P2)

**Goal**: a daily GA4 organic conversions monitor and email notifications.

**Independent Test**: a 30% key-event drop above the minimum sample gives a critical incident and an email to a member whose filter includes critical; a warning-only member gets in-app only.

- [X] T063 [US9] (D1) Create `src/server/features/monitoring/services/collectors/analytics.ts` using `Ga4OrganicOverviewService` with the organic filter and a daily `date` dimension:
  - **Windows**: end on the day before yesterday in the property time zone; 7-day current and previous windows; 28-day baseline.
  - **Snapshots**: `organic_sessions`, `organic_key_events`, `organic_transactions`, `organic_revenue`.
  - **Errors**: `ga4_reconnect_required` or not connected (`src/server/lib/ga4Errors.ts`) gives `source_disconnected` as for GSC.
  - Register the collector.
- [X] T064 [US9] (D1) Extend `notifications.ts` with email:
  - Recipients from FR-060 whose `email` filter admits the severity.
  - One `sendLoopsTransactionalEmail` per user per run, with template `LOOPS_MONITORING_ALERT_TEMPLATE_ID`, idempotency key `run:<runId>:user:<userId>`, and data: project name, incidents (title, severity, link) and recoveries.
  - Set `emailed_at`.
  - Skip silently when `LOOPS_API_KEY` or the template id is unset.
  - Email links point only to signed-in app routes (`/p/$projectId/monitoring`, `/monitoring/alerts`) and never carry tokens (FR-101).
  - Expose `emailAvailable` in `getMonitoringSetup`.
  - Add `LOOPS_MONITORING_ALERT_TEMPLATE_ID` to the env typing and to `everyapp.config.ts` secrets as optional, with a `why`.
- [X] T065 [US9] (D1) Write a service test, `src/server/features/monitoring/services/notifications.test.ts`, with a stubbed Loops sender: one email per user per run listing several incidents (FR-062), and a warning incident sends no email to a critical-only member.

---

## Phase 12: User Story 10 – Performance, AI Visibility and SSL (Priority: P3)

**Goal**: the remaining monitors.

**Independent Test**: LCP 4.6 s, an 11-point visibility drop across two runs, and a certificate expiring in 10 days give three critical incidents.

- [X] T066 [P] [US10] (E1) Create `src/server/features/monitoring/services/collectors/performance.ts`: at most 10 priority pages, mobile, through `src/server/lib/dataforseo/lighthouse.ts`, parsed with `src/server/lib/lighthouseStoredPayload.ts` into `lcp_ms`, `inp_ms`, `cls`, `ttfb_ms` and `performance_score`. It is metered and records `credits_used`. Register it.
- [X] T067 [P] [US10] (E1) Create `src/server/features/monitoring/services/aiVisibilityMonitor.ts`:
  - **`onAiRunCompleted(runId)`**: creates a `monitor_runs` row with `trigger = ai_run`, builds `brand_visibility` (mention rate over answered observations, as in `aiVisibilityTrend.ts`) and `owned_citation_rate` snapshots at project and watched prompt-group scope, and calls `evaluateRun` (T021), which handles the baseline, `last_success_at` and notifications. Call it from the final step of `src/server/workflows/AiVisibilityWorkflow.ts`, logging errors without failing the run.
  - **Setup**: in `MonitoringSetupService`, raise a tracker `schedule_interval` slower than weekly to `weekly`, storing `previous_ai_interval`, and restore it on disable.
- [X] T068 [P] [US10] (E1) Create `src/server/features/monitoring/services/collectors/ssl.ts`:
  - Fetch `https://crt.sh/?q=<host>&output=json` (a fixed provider URL with the shared timeout) and pick the newest certificate covering the host that is valid now.
  - Store `ssl_days_left`.
  - A failed or empty lookup gives `data_quality = failed`.
  - Register it.
- [X] T069 [US10] (E1) Extend `src/shared/monitoring/evaluate.test.ts` with: LCP 4.6 s fires critical, an AI drop in only one run gives no finding, and `ssl_days_left = 10` fires critical.

---

## Phase 13: User Story 11 – Weekly digest (Priority: P3)

**Goal**: an opt-in weekly summary per member.

**Independent Test**: after a week with two opened incidents and one resolved, the digest lists them, only for projects the member can access.

- [X] T070 [US11] (E2) Create `sendWeeklyMonitoringDigest()` in `src/server/features/monitoring/services/notifications.ts`, called from `runDailyMaintenance` (`src/server/maintenance/dailyMaintenance.ts`) on Mondays in UTC with its once-per-day guard. For each member with `weekly_digest = true`, build per accessible project the incidents opened and resolved, the largest changes, backlink gains and losses, and credits used in the past 7 days, then send one `sendLoopsEvent` with idempotency key `digest:<isoWeek>:<userId>`. Skip without Loops.

---

## Phase 14: Polish & Cross-Cutting Concerns

- [X] T071 [P] (A2) Add retention to `runDailyMaintenance` as `purgeMonitoringHistory()`: delete `metric_snapshots`, `backlink_changes` and `monitor_runs` older than 13 months, and `monitoring_notifications` older than 90 days, in chunked batches (FR-024).
- [X] T072 [P] (F1) Write the user docs in `web/content/docs/` (monitoring setup, presets and thresholds, how incidents open, resolve and reopen, backlink change types, costs, and the SSL Certificate Transparency limitation), following the `openseo-review-web-content` skill.
- [X] T073 [P] (F1) Write `docs/maintainers/specs/0028-seo-monitoring-alerts.md` (0027 was already taken) as a public design record: what it does, how it works (scheduling, evaluation, incidents, backlink state) and the rejected alternatives from research.md, with no line numbers, migration mechanics, test plans, costs or internal infrastructure details.
- [X] T074 (F1) Run quickstart.md scenarios 1–18 against a local dev server (`pnpm dev`, cron triggered with `curl "http://localhost:<port>/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"`). Also check SC-010 (compare `credits_used` with `estimated_credits` over the runs of a seeded project: within 15%) and the plan's dashboard target (agency dashboard under 2 s with 100 seeded monitored projects). Then run the `merge-ready` skill. Add an entry to `docs/maintainers/review-guidelines.md` only if review surfaces a recurring invariant, for example "monitoring incidents never resolve on incomplete data".
  - Done locally in self-host mode without a DataForSEO key: scenarios 1, 2 (free monitors), 5 (server error on a money page), 9, 10 (recovery and asset removal), 12, 15, 16 and 18 (in-app), plus the scheduler check. Agency dashboard timing: about 90 ms server-side for 100 monitored projects (seeded with 700 schedules, 9,000 daily scores, 30,000 runs, 10,000 incidents and 200,000 backlink changes), from eight organization-wide aggregate queries. With a DataForSEO key, on one test project: scenario 3 (a domain marked important disappears: lost_domain and lost_link, one incident with evidence), 4 (links that only leave the sample are not lost) and 7 (a position of 3, then a real reading of 8: one critical rank_drop_positions incident). The live runs exposed bugs fixed in the same pass: an invalid lost-links filter, subdomain links read as lost domains, old links of a newly marked domain reported as new, marked domains missing from the estimate. SC-010 in self-host mode, where runs spend no credits, compared the provider balance with the USD estimate: runs cost $0.82–0.95 against $0.89 after the first run (within 15%). Not covered: hosted credit accounting.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (T001–T002)** → **Foundational (T003–T023)** → every user story phase.
- **US1 (Phase 3)** needs Foundational only. US2, US3, US4 and US5 need Foundational and use the US1 setup UI for configuration, but their collectors and tests do not depend on US1 tasks and can be built in parallel with it.
- **US6 (Phase 8)** needs Foundational. It is useful once any of US2–US5 produces incidents. T055–T056 (MCP) need T046–T050.
- **US7** needs US6 (incident status hooks). **US8** needs US7. **US9** needs US6 (notifications). **US10** needs Foundational and, for T067, the AI tracker hook. **US11** needs US9.
- **Polish**: T071 after T004; T072–T074 last.

### PR mapping (plan.md Delivery)

A1 = T001–T012 · A2 = T013–T029 and T071 · B1 = T035–T037 · B2 = T043–T045 · B3 = T038–T042 · B4 = T030–T034 · C1 = T046–T054 · C2 = T055–T056 · D1 = T063–T065 · D2 = T057–T059 · D3 = T060–T062 · E1 = T066–T069 · E2 = T070 · F1 = T072–T074

### Within each story

Repository → collector or service → registration in the workflow → service test → server functions → UI.

## Parallel Opportunities

- **Phase 1**: T001 and T002.
- **Phase 2**: T007, T008, T011 and T012 in parallel after T001. T013 and T014 in parallel. Schema tasks T003–T005 touch the same files, so they are sequential.
- **After Foundational**: four developers can take B1 (US3), B2 (US5), B3 (US4) and B4 (US2) at once, each touching only its own collector file plus one registry line.
- **US1**: T028 and T029 in parallel with T026 and T027.
- **US6**: T054 in parallel with T052 and T053.
- **US10**: T066, T067 and T068 in parallel.
- **Polish**: T071, T072 and T073 in parallel.

### Parallel example: monitor collectors after Foundational

```text
Developer A: T035 → T036 → T037   (indexation, B1)
Developer B: T043 → T044 → T045   (Search Console, B2)
Developer C: T038 → T039 → T040 → T041 → T042   (rankings, B3)
Developer D: T030 → T031 → T032 → T033 → T034   (backlinks, B4)
```

## Implementation Strategy

### MVP first

1. Phases 1–2 (A1, A2): the foundation, scheduler, workflow and incident engine.
2. Phase 3 (US1): monitoring can be configured with a cost preview.
3. Phases 4–7 (US2–US5) in parallel: the four monitors the user asked for first.
4. Phase 8 (US6): incidents become workable, with assignment, Actions, notifications and agent tools.
5. **Stop and validate** against spec section 11 with quickstart scenarios 1–15 and 17.

### Incremental delivery

- **Second release (P2)**: US9 (Analytics, email), US7 (project dashboard), US8 (agency dashboard).
- **Third release (P3)**: US10 (performance, AI Visibility, SSL), US11 (digest).
- F1 docs land with the first public release of the feature and are updated as later phases ship.
