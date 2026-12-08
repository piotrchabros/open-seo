# Implementation Plan: SEO Monitoring and Alerts

**Branch**: `004-seo-monitoring-alerts` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/004-seo-monitoring-alerts/spec.md`

## Summary

Each project gets recurring monitors, stored measurements, threshold rules from editable presets, deduplicated incidents with a life cycle, in-app and email notifications, a project dashboard with a health score, an agency dashboard and alert center, and read-and-triage MCP tools.

Approach:

- **Schedule on the existing 5-minute tick**: a per-monitor `next_check_at` is claimed by compare-and-set, and one new `MonitorRunWorkflow` runs collect → validate → store → evaluate → notify (research.md R1, R2).
- **Reuse sources instead of duplicating them**:
  - rankings evaluate Rank Tracker runs and add daily subset runs for priority keywords (R3);
  - AI Visibility evaluates tracker runs (R9);
  - indexation uses the SSRF-safe readiness fetch, robots and sitemap helpers (R5);
  - performance uses the audit's DataForSEO Lighthouse (R8);
  - GSC asks for final data only (R6).
- **Backlinks as current state plus a change log**: a full referring-domain list, 20 links per domain, all links for marked domains, and provider-confirmed losses (R4).
- **Pure rule evaluators** over fixed rule kinds, with thresholds in rows (R11). The database enforces one open incident per problem with a partial unique index (R12).
- **Same billing seam as rank checks**: the system customer, `meterDataforseoCall`, `credits_used` per run, and a per-project monthly limit (R14).
- **Actions from incidents** through `createAction` with a new source kind and evidence rows (R15).

## Code facts behind this design

1. The `scheduled` handler is in `src/server.ts`. The `*/5` branch runs `runScheduledRankChecks`, `runScheduledAiVisibility`, `sendFirstAuditEmails` and `runDailyMaintenance` in `Promise.allSettled`. Docker's `scripts/selfhost-scheduler.mjs` fires only `*/5`.
2. Due work is found by `next_check_at` and claimed with a compare-and-set (`RankTrackingRepository.getDueConfigsWithOrganization`, `claimDueConfig`; `AiVisibilityRepository.listDue`, `claimDueTracker`).
3. Workflows are bound in `wrangler.jsonc`, `wrangler.standalone.json` and `everyapp.config.ts`: `RankCheckWorkflow`, `AiVisibilityWorkflow`, `LocalRankWorkflow`, `GrowthJobWorkflow`, plus `SiteAuditWorkflow` in the audit worker.
4. **Rank Tracker**:
   - The schedule is per config only (`rank_tracking_configs.schedule_interval`: daily, weekly, monthly or manual), and `pinned_at` is display-only.
   - Subset runs exist (`is_subset_run`, `keywordIds` in `beginRankCheckRun`).
   - A failed reading writes no `rank_snapshots` row, and `position = null` means not found.
   - The estimate maths is in `src/shared/rank-tracking.ts` (`estimateScheduledRankCheckCredits`).
5. **AI Visibility**: `ai_trackers` has `schedule_interval` and `next_check_at`. Run statuses include `partial`. The visibility mention rate per run is in `aiVisibilityTrend.ts`.
6. **Lighthouse**: it comes from DataForSEO (`src/server/lib/dataforseo/lighthouse.ts`, $0.005 per page) and is parsed by `lighthouseStoredPayload.ts` into `lcp_ms`, `inp_ms`, `cls` and `ttfb_ms`.
7. **Search Console and GA4**:
   - GSC is queried through `createGscClient(...).querySearchAnalytics` with a `dataState` option; daily rows come from `buildDailyTrend`.
   - GA4 organic reports come from `Ga4OrganicOverviewService` (sessions, keyEvents, transactions, purchaseRevenue).
   - Reconnect errors are classified in `gscErrors.ts` (`isExpectedGrantFailure`) and `ga4Errors.ts` (`ga4_reconnect_required`).
8. **Backlinks**:
   - DataForSEO endpoints are in `src/server/lib/dataforseo/backlinks.ts`: `referring_domains/live`, `backlinks/live` with `status: live|lost|all`, `mode`, filters and fields such as `is_lost`, `lost_date`, `is_broken` and `backlink_spam_score`.
   - Pricing is $0.024 per task plus $0.000036 per row.
   - Nothing is persisted today: there is a 6-hour R2 cache only, and the legacy `backlink_snapshots` holds aggregates and is no longer written.
9. **Billing**:
   - `meterDataforseoCall(s)` reserves and settles through Autumn. Scheduled jobs use `{ userId: "system", organizationId, projectId }`.
   - Self-host skips metering.
   - `AppError("INSUFFICIENT_CREDITS")` is mapped for MCP and UI.
10. **Actions**:
    - Schema: `growth_actions` has `assigneeUserId` and `dedupeKey`, alongside `growth_action_sources`, `growth_action_evidence` and `growth_action_events`.
    - `createAction` in `editActions.ts` dedupes by `dedupeKey` but writes no evidence.
    - `listAssignableMembers` in `assignees.ts` covers all three auth modes.
11. **Notifications and email**: there is no in-app notification table or bell. Email goes only through Loops (`sendLoopsTransactionalEmail`, `sendLoopsEvent`) and is skipped silently without `LOOPS_API_KEY`. `firstAuditEmails.ts` is the cron-driven template to copy.
12. **Indexation helpers**: `fetchReadinessPage` returns the status, final URL, HTML and `X-Robots-Tag` with validated manual redirects. `fetchRobotsTxt`, `parseRobotsTxt`, `discoverSitemapEntries` and `analyzeHtml` (canonical, robots meta) all exist.
13. **MCP**: tools are `{ name, config, handler }` registered in `registerOpenSeoTools` (`src/server/mcp/server.ts`) and scoped by `withMcpProjectAuth`. Output schemas spread `optionalMetaOutputSchema`.
14. **Current versions**: plugin 1.0.52, SQLite migration 0107, Postgres migration 0085, last maintainer spec 0026.

## Technical Context

- **Language/Version**: TypeScript 5 strict, React 19.
- **Dependencies**: TanStack Start, Router, Query and Form; Drizzle; Cloudflare Workflows; the existing DataForSEO, GSC, GA4 and Loops clients; remeda. **No new dependencies.**
- **Storage**: D1 (SQLite) and Postgres in parity, with one additive migration per dialect for the new tables (data-model.md).
- **Testing**: Vitest. Evaluators are pure with fixtures. Services use `createTestDb`. Also the schema-parity, migration, project-deletion and MCP output-schema tests, and the MCP isolation e2e.
- **Target**: Cloudflare Workers (hosted, self-host, Every App) and Docker/Postgres.
- **Type**: single full-stack app.
- **Performance**:
  - A monitor run for a project with 100 priority pages and 5,000 referring domains finishes within 10 minutes.
  - Each 5-minute tick claims at most 50 schedules.
  - The dashboards load in under 2 s for an organization with 100 monitored projects, using aggregates from indexed queries and no per-project fan-out to providers.
- **Constraints**:
  - Tenant scoping on every read and write.
  - SSRF rules for every direct fetch.
  - 100 bound parameters per D1 statement.
  - Workers subrequest limits: at most 25 page fetches per workflow step.
  - Billing only through the metering seam.
  - No incident from incomplete data.
- **Scale**:
  - Up to 100 priority pages plus 100 sampled sitemap URLs per project.
  - 20,000 link rows per backlink run.
  - 13 months of history.
  - About 200 projects per organization.

## Constitution Check

The constitution file is an unfilled template, so there are no constitution gates. The repository rules in AGENTS.md and `docs/maintainers/review-guidelines.md` apply instead:

| Rule | Status |
|---|---|
| Server function → service → repository | Yes. `serverFunctions/monitoring.ts` → `features/monitoring/services` → `repositories` |
| Dual dialect, additive schema | Yes. New tables only, partial unique index supported in both (data-model.md) |
| Normalized data, no relational data in JSON | Yes. Evidence, events, notification links, responsible members and domain marks are rows; rules are columns (R11) |
| Zod at trust boundaries | Yes. Every input, provider response (existing schemas) and URL param |
| Tenant scoping | Yes. `requireProjectContext` and `withMcpProjectAuth`; organization views join on the active organization (data-model.md, Tenant isolation) |
| SSRF handling | Yes. Indexation uses `fetchReadinessPage` and `validatePageUrl` with manual redirect revalidation (R5) |
| Billing seams | Yes. `meterDataforseoCall` with the system customer and the paid-plan check; estimate before enable; `credits_used` recorded (R14) |
| Reuse before new helpers | Yes. Rank Tracker, AI tracker, readiness fetch, Lighthouse parser, `createAction`, `listAssignableMembers`, Loops sender |
| Plugin bump for new MCP tools | Yes. One patch bump in the PR that adds the six tools |
| Specs in `docs/maintainers/specs/` are public design records | Yes. The last PR adds `0028-seo-monitoring-alerts.md` without line numbers or internal details |
| Every App: resources declared in `everyapp.config.ts` | Yes. `MONITOR_RUN_WORKFLOW` is added there, not only in wrangler |

Re-check after design: passes. One addition is justified under Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/004-seo-monitoring-alerts/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── rules.md
│   └── interfaces.md
└── tasks.md            # created by /speckit-tasks
```

### Source code (repository root)

```text
src/shared/monitoring/                         # new, pure
├── rules.ts                                   # RULE_KINDS, areas, metrics, title and fix templates
├── evaluate.ts                                # evaluators per kind (contracts/rules.md)
├── presets.ts                                 # five presets
├── health.ts                                  # health score and bands
└── cost.ts                                    # monthly estimate maths per monitor

src/types/schemas/monitoring.ts                # enums and Zod inputs
src/db/monitoring.schema.ts, src/db/pg/monitoring.schema.ts
drizzle/sqlite/0108_*.sql, drizzle/pg/0086_*.sql

src/server/features/monitoring/
├── repositories/MonitoringRepository.ts       # profiles, schedules, assets, rules, runs, snapshots
├── repositories/IncidentRepository.ts         # incidents, evidence, events
├── repositories/BacklinkStateRepository.ts    # domains, links, changes
├── repositories/NotificationRepository.ts
├── services/MonitoringSetupService.ts         # setup, presets, tracker interval raise and restore
├── services/MonitoringCostService.ts
├── services/scheduledMonitoring.ts            # runScheduledMonitoring (R1)
├── collectors/{indexation,searchConsole,analytics,backlinks,backlinkDiff,performance,ssl}.ts
├── services/rankingsMonitor.ts                # onRankRunCompleted and priority subset runs
├── services/aiVisibilityMonitor.ts            # onAiRunCompleted
├── services/IncidentService.ts                # apply findings, status, assign, mute, Action
├── services/notifications.ts                  # recipients, grouping, Loops
├── services/healthScore.ts
└── services/dashboards.ts                     # project and agency aggregates

src/server/workflows/MonitorRunWorkflow.ts     # new
src/server.ts                                  # cron hook and workflow export
wrangler.jsonc, wrangler.standalone.json, everyapp.config.ts   # MONITOR_RUN_WORKFLOW
src/server/workflows/RankCheckWorkflow.ts, AiVisibilityWorkflow.ts   # completion hooks
src/server/maintenance/dailyMaintenance*       # retention and digest
src/server/features/growth-actions/services/editActions.ts      # evidence on create
src/types/schemas/growthActions.ts             # monitoring_incident source kind
src/serverFunctions/monitoring.ts
src/server/mcp/tools/monitoring-tools.ts, src/server/mcp/server.ts, src/server/features/sam/samChatTools.ts
plugins/openseo/{.codex-plugin,.claude-plugin,.cursor-plugin}/plugin.json

src/routes/_app/p/$projectId/monitoring.tsx    # project dashboard, alerts, backlink changes, settings
src/routes/_app/monitoring.tsx                 # agency dashboard
src/routes/_app/monitoring_.alerts.tsx         # alert center
src/client/features/monitoring/                # SetupWizard, CostPreview, RuleEditor, IncidentSheet,
                                               # HealthScoreCard, AreaSection, BacklinkChangesTable,
                                               # AgencyTable, AlertFilters, NotificationBell
web/content/docs/                              # user docs
docs/maintainers/specs/0028-seo-monitoring-alerts.md
```

**Structure Decision**: the existing single full-stack app layout. The new modules are `src/shared/monitoring/` (pure logic shared by server and client: cost preview and rule display) and `src/server/features/monitoring/`.

## Delivery

| PR | Stories | Contents | Depends on | Plugin |
|---|---|---|---|---|
| A1 | foundation | Schema and migrations, enums, pure rules, evaluators, presets, health, cost with fixture tests | — | — |
| A2 | US1 | Setup service and server functions, assets, responsible members, rules editing, cost estimate and limits, scheduler hook, `MonitorRunWorkflow` skeleton, bindings in all three configs, incident service (apply, dedup, cooldown, resolve), minimal settings UI | A1 | — |
| B1 | US3 | Indexation collector and rules | A2 | — |
| B2 | US5 | Search Console collector and `source_disconnected` | A2 | — |
| B3 | US4 | Rankings monitor: run hook, subset runs, interval raise and restore | A2 | — |
| B4 | US2 | Backlink state, diff, change history UI, domain marks | A2 | — |
| C1 | US6 | Alert center, incident sheet, assign, mute, Action from incident (with evidence), in-app notifications and bell | A2 (works with any B) | — |
| C2 | US6, FR-095 | MCP tools and AI Agent tool map | C1 | bump |
| D1 | US9 | Analytics collector, Loops email, notification preferences | C1 | — |
| D2 | US7 | Project dashboard and health score | C1 | — |
| D3 | US8 | Agency dashboard | D2 | — |
| E1 | US10 | Performance, AI Visibility hook, SSL | A2 | — |
| E2 | US11 | Weekly digest | D1 | — |
| F1 | all | User docs, maintainer spec 0028, review-guidelines entry only if a recurring invariant appears | last | — |

The P1 slice the user asked for first is A1, A2, B1 to B4, C1 and C2. B1 to B4 can run in parallel after A2.

## Risks

- **Backlink cost on very large profiles**: the 20,000-row cap and the preview from summary counts keep runs bounded. A profile above the cap gets partial link-level coverage, which the dashboard shows.
- **SSL via Certificate Transparency** (R10): an issued but undeployed certificate reads as fine. The user docs say so.
- **Raising the Rank Tracker interval** changes a setting users see. The setup screen states it, and disabling restores it (R3).

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| New workflow binding `MONITOR_RUN_WORKFLOW` | Durable, retried multi-step runs per monitor (FR-004) shared by seven collectors | Inline cron execution has no retries and a CPU budget; `GrowthJobWorkflow` is shaped for single confirmed paid jobs |
| In-app notification tables and bell | FR-060 needs in-app notifications and none exist | A general notification system would be speculative; this one is scoped to monitoring |

## Implementation notes

Where the build differs from the design above:

- **Paths and numbering**: collectors live in `src/server/features/monitoring/collectors/`, with the backlink diff split into `backlinkDiff.ts`. Migrations are SQLite `0112` and Postgres `0090`. The maintainer spec is `0028` (0027 was taken).
- **Credits**: one credit hold covers a whole run and settles against provider cost. The cost preview assumes 500 referring domains before a project's first backlink run.
- **Quality domains**: `QUALITY_DOMAIN_RANK = 30` on the 0–100 scale the collector requests (300 on DataForSEO's 0–1000).
- **Service names**: notifications are in `monitoringNotifications.ts`, incident work in `IncidentWorkService.ts`, the weekly digest in `weeklyDigest.ts`, and the system findings (credit limit, source disconnected) in a leaf module `systemFindings.ts` that breaks an import cycle between scheduling and evaluation.
- **Skipped runs**: a source finding on a skipped run (credit limit, disconnected source) bypasses the baseline gate, so a paused or disconnected monitor alerts on its first run.
- **Email**: needs Loops and `BETTER_AUTH_URL` for app links. Every App installs have no public app URL in config, so they get in-app notifications only; no Every App config entry was added.
- **Digest**: the idempotency key is `digest:<isoWeek>:<orgId>:<userId>`, one event per member per organization.
- **AI visibility**: the monitor evaluates at project scope only; prompt groups are not a scope yet.
- **Performance**: the dashboard shows the project-level average `performance_score`; per-page Core Web Vitals are stored and alerted on but not charted.
- **Navigation**: the bell sits in the sidebar footer, and the organization monitoring view is under **Monitoring** in the account dropdown.
- **MCP**: `list_monitoring_incidents` refuses a project outside the credential's organization with `FORBIDDEN` instead of returning an empty list.
