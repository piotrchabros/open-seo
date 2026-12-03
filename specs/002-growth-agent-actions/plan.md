# Implementation Plan: Growth Agent, Actions and Content Plan

**Branch**: `002-growth-agent-actions` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-growth-agent-actions/spec.md`

## Summary

The feature adds one action queue over the existing findings, then four things on top of it:

- a rule-ranked growth analysis with chat
- topics and a plan built from search demand
- stored fan-out queries
- before and after measurement

Approach:

- **Reference, don't copy.** `growth_actions` points at content recommendations, schema recommendations, audit issue types, cited pages, brand statements and topics through `growth_action_sources`. Those records stay the source of truth.
- **Reconcile on read.** One idempotent function, `syncActions(projectId, actor)`, runs before every actions read, after user changes made at a source, and once a day. The daily pass covers projects with at least one action whose status is not `proposed` or `no_longer_applies`, oldest `actions_synced_at` first, within a 60 s budget. Proposals are refreshed on read. The daily pass, not the refresh on read, is what notices a resolved problem that returns (FR-107, see research.md R2). Known limit: an audit problem that is resolved and returns between two syncs is not seen as a return.
- **Rules rank, models only write and group.** Scoring is a pure function. Without a key, every step falls back to rule text or rule grouping.
- **The analysis buys no third-party data.** It reads stored data, the free Google APIs and free page fetches. The only paid step is optional model text.
- **Reuse `GrowthJobWorkflow`, KV, cron and billing.** There is no new binding.

## Code facts behind this design

All of these were read in the repo. Items marked "verify" are confirmed by a builder in code or with a real response before the design relies on them.

1. **No user path dismisses or closes a content recommendation today.** `dismissed` exists only in the enum, and `upsertRecommendations` reopens any `done` row that is still a candidate. The dismissal requirement (FR-210) therefore needs a source-side change.
2. **A closed content recommendation is not always a solved problem.** A `write` row closes as soon as a content item exists, even at brief stage. It also closes when priority drops below 3 or the prompt is archived.
3. **Schema recommendations block re-creation after dismissal.** `dismissed` is terminal and goes into the `blocked` set in `schemaCheckJob.ts`. A check never moves `dismissed` to `resolved`. `markDeployed` works only from stage `deploy`.
4. **`audit_issues` has no status.** Audits finish in the separate lean audit worker (`src/audit-worker.ts`), so no action code may be imported there.
5. **The 5-minute cron must not call providers.** Every App gateway attribution requires a Workflow that carries the organization. `TrafficService.syncDueSitemaps` is the precedent: `startGrowthJob` with no customer.
6. **The Every App transfer remaps only columns ending in `user_id`.** Non-excluded tables move automatically.
7. **`scripts/migrate-d1-to-postgres.ts` assumes there are no foreign-key cycles.**
8. **SAM runs tools with no approval step**, and some of those tools start paid jobs. `useAgentChat` exposes `addToolApprovalResponse`, and Think 0.19 supports the AI SDK's `needsApproval`. The client has no approval UI yet. `SamChatAgent.importTranscript(messages)` in `src/server/features/sam/SamChatAgent.ts` adds messages without running a turn.
9. **The `OPENROUTER_AUTH_FAILED` code and its client copy exist.** Only the chat fails to surface them (T560).
10. **`ContentService.createItem({origin:"title"})` makes a paid prompt-proposal call** when a key exists.
11. **`SearchOpportunityService` throws without GA4.** `resolveDateRange` applies a 3-day Search Console lag.
12. **`llmResponseResultSchema` already has `fan_out_queries`.** `parseLlmResponseAnswer` and `parseDataforseoAnswer` drop it.
13. **`AiVisibilityWorkflow` runs a quiet `content-recommendations` step after the first mention assessment.** Late reads, settlement and a late assessment follow it, so it is not the last step.
14. **Current versions**: plugin 1.0.40, last SQLite migration 0095, last maintainer spec 0023.
15. **`Markdown.tsx` renders only absolute http(s) links** (`safeHttpUrl`).

## Technical Context

- **Language/Version**: TypeScript 5 strict, React 19
- **Dependencies**: TanStack Start, Router, Query, Table and Form; Drizzle; `ai` v6 with the OpenRouter provider; `@cloudflare/think` 0.19; recharts; remeda; tldts; htmlparser2. **No new dependencies.**
- **Storage**: D1 (SQLite) and Postgres in parity. KV only for the existing daily-maintenance marker. No new R2 use.
- **Testing**: Vitest, `createTestDb`, and the output-schema contract, schema-parity and sqliteMigrations tests
- **Target**: Cloudflare Workers (hosted, self-host, Every App) and Docker/Postgres
- **Type**: single full-stack app
- **Performance**:
  - Actions list, including sync, under 2 s for 1,000 actions and an audit with 10,000 issue rows (issues are counted with SQL `GROUP BY`).
  - Analysis under 3 minutes.
  - Topic build of 2,000 keywords under 10 minutes.
- **Constraints**:
  - additive migrations in both dialects
  - 100 bound parameters per D1 statement
  - no foreign-key cycles
  - tenant scoping everywhere
  - the cron calls no provider
  - the audit worker stays lean
  - paid work fails closed
  - stage 1 needs no model key. Import, review, status changes, assignment, completion, re-check and export make no model calls. The only model calls in stage 1 are opt-in and started by the user: the Outreach draft (A5), after its cost is confirmed, and generation in the existing article wizard. Without a key, Outreach shows the template.
- **Scale**:
  - 21 new tables (counted from the data model), plus one additive column on an existing table (`closed_by_user` on `content_recommendations`)
  - 5 new growth-job kinds
  - 41 server functions (the combined "list / get" and "estimate / start" rows counted as separate functions), 15 MCP tools
  - 1 new page (Actions), an extended Content page, and the Sources page with classification

No clarification items are open. The provider behaviour that is still unknown (fan-out fields) is isolated behind a tolerant parser and the FR-405 gate.

## Constitution Check

The constitution is an unfilled template, so the gates are `AGENTS.md` and `docs/maintainers/review-guidelines.md`.

| Gate | Pre | Post | Evidence |
|---|---|---|---|
| Simple, flat code | PASS | PASS | One sync function, one scoring module, no source-adapter framework (R1–R5) |
| Reuse first | PASS | PASS | GrowthJobWorkflow, fetchReadinessPage, aiVisibilityMatching, SearchOpportunityService, keyword_metrics, withResearchAdmission, DataTable, exportRows, importTranscript |
| Server function → service → repository | PASS | PASS | contracts/server-functions.md |
| SQLite and Postgres parity | PASS | PASS | Portable types. Nullable or defaulted additive columns. Hand-written `src/db/pg/*` mirrors. |
| Normalized relations | PASS | PASS | Sources, targets, evidence, competitors, keyword sources and pages are child tables with foreign keys |
| Tenant scoping | PASS | PASS | `requireProjectContext`, `withMcpProjectAuth`, `project_id` in every query. The assignee is validated against members. |
| Postgres client scope | PASS | PASS | Every job step uses `pgStep`. Chat tools use the existing adapter. |
| Atomic writes and concurrency | PASS | PASS | Guarded batch on `last_event_id` (R3). Partial unique active-run indexes. Deterministic keys. |
| Stale takeover for workflow status | PASS | PASS | Analyses, topic builds and re-checks (R8, R15, R7) |
| Billing fails closed, DataForSEO seam | PASS | PASS | Admission before each model call, metered client for keyword data, cap check before each purchase |
| SSRF | PASS | PASS | `fetchReadinessPage` only. Every redirect hop is revalidated. |
| Safe links | PASS | PASS | SafeExternalLink and the shared Markdown renderer |
| Untrusted text is data | PASS | PASS | Text-only model calls with no tools. Ids are whitelisted. (R9) |
| Every App | PASS | PASS | No new public route. `*_user_id` naming. Provider calls run inside jobs with an organization. |
| Tests | PASS | PASS | Service-level tests on `createTestDb`. No ORM mocks. |
| Plugin versions | PASS | PASS | One patch bump per PR that adds MCP tools (R22) |
| Knip | PASS | PASS | Every PR ships its exports with a consumer |
| Public docs | PASS | PASS | Design record `docs/maintainers/specs/0024-growth-actions-and-content-plan.md`, without mechanics. User docs only for shipped behaviour. |

## Project Structure

### Documentation (this feature)

```text
specs/002-growth-agent-actions/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── server-functions.md
│   ├── mcp-tools.md
│   └── growth-jobs.md
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks, later)
```

### Source Code (repository root)

**New files**

```text
src/db/growth-actions.schema.ts    growth_settings, growth_actions, growth_action_{sources,targets,evidence,events,baselines,measurements}
src/db/cited-pages.schema.ts       cited_pages, cited_page_competitors
src/db/growth-analysis.schema.ts   growth_analyses, growth_analysis_inputs, growth_analysis_actions
src/db/content-plan.schema.ts      content_topic_builds, content_topics, content_topic_keywords, content_keyword_{sources,pages,fetches}, content_plan_items
src/db/pg/                         a Postgres mirror of each of the four files above
src/shared/{growth-scoring,action-keys,directory-hosts,growth-analysis-cost}.ts
src/types/schemas/{growthActions,growthAnalysis,contentPlan,fanOut}.ts
src/server/features/growth-actions/
  repositories/{GrowthActionRepository,growthActionImportRepository,CitedPageRepository,ImpactRepository}.ts
  services/{GrowthActionService,syncActions,importFindings,actionSteps,actionRecheckJob,assignees,
            citedPageClassification,citedPageCheckJob,CitedPageService,outreachDraft,
            impactCapture,impactCaptureJob,ImpactService}.ts
src/server/features/growth-analysis/
  repositories/GrowthAnalysisRepository.ts
  services/{GrowthAnalysisService,growthAnalysisJob,analysisCandidates,analysisText,
            scheduledGrowthAnalysis,analysisConversation}.ts
src/server/features/content-plan/
  repositories/{ContentTopicRepository,ContentPlanRepository}.ts
  services/{ContentTopicService,topicBuildJob,topicGrouping,topicModelGrouping,topicScoring,
            ContentPlanService,calendarFill,topicBrief}.ts
src/server/features/ai-visibility/{repositories/aiFanOutRepository,services/aiFanOut}.ts
src/server/lib/audit/crawled-page.ts     extracted from site-audit-workflow-helpers.ts
src/server/mcp/tools/{growth-action-tools,growth-analysis-tools,content-plan-tools,fan-out-tools,growth-impact-tools}.ts
src/serverFunctions/{growthActions,growthAnalysis,contentPlan,fanOut}.ts
src/routes/_app/p/$projectId/actions.tsx
src/client/features/growth-actions/{ActionsPage,ReviewList,TasksTable,IssuesTable,ActionSheet,ActionForm,
            ActionNextStep,OutreachPanel,AnalysisPanel,AnalysisStartDialog,ImpactTable,queries,exportActions}.tsx|ts
src/client/features/content/plan/{TopicsTable,TopicSheet,PlanCalendar,ContentOverviewTab}.tsx
src/client/features/ai-visibility/FanOutQueries.tsx   + a route under ai-visibility/
docs/maintainers/specs/0024-growth-actions-and-content-plan.md
docs/maintainers/fan-out-comparability.md   (method only, no results; run approved as a spend, then dropped by the user on 2026-12-03 (T210))
scripts/fan-out-comparability.ts            F0: paid comparison, local JSONL output, no database writes
```

**Changed files**

- Schema: `src/db/{schema,d1/schema,pg/schema}.ts`, `schema-parity.test.ts`, `content.schema.ts` and its pg mirror (`closed_by_user`), `ai-visibility.schema.ts` and its pg mirror (`ai_fan_out_queries`), `drizzle/{sqlite,pg}`
- Content: `ContentRepository.ts`, `contentRecommendations.ts`, `ContentService.ts`, `serverFunctions/content.ts`, `RecommendationsTable.tsx`, `ContentPage.tsx`, `types/schemas/content.ts`
- Schema markup: `SchemaMarkupRepository.ts`, `SchemaMarkupService.ts`, `schemaCheckJob.ts`
- Comparison (F0): `src/server/lib/dataforseo/ai-tracking.ts` (export only), `package.json`
- Workflows: `growthJobs.ts`, `GrowthJobWorkflow.ts`, `AiVisibilityWorkflow.ts`, `site-audit-workflow-helpers.ts`
- AI visibility: `dataforseoEvidence.ts`, `AiVisibilityRepository.persistAnswer`, the sources table UI
- Chat: `src/server/features/sam/SamChatAgent.ts`, `samChatTools.ts`, `samSystemPrompt.ts`, `SamConversation.tsx`, `SamChat.tsx`, `SamSidebarPanel.tsx`, `ChatMessage.tsx`, `serverFunctions/sam.ts`
- Shell: `navigation/items.ts`, `Sidebar.tsx`
- Platform: `src/server.ts` (schedule, stage 4), `dailyMaintenance.ts`, `mcp/server.ts`, `AccountDeletionRepository.ts` and its test, `billing-credit-features.ts`, the three `plugin.json` files

**Structure Decision**: vertical slices in the existing layout. The sync modules (`syncActions.ts`, `importFindings.ts` and the repositories) import source repositories only, never a source service, `GrowthActionService` or `actionSteps.ts`. `actionSteps.ts` and the job handlers may call source services. Source services may import `syncActions.ts` only. That keeps the import graph acyclic.

## Delivery order

Every PR ships with a consumer and with its migration pair.

| PR | Stage/Story | Content | Depends on | Open need | MCP tools → bump |
|---|---|---|---|---|---|
| A1 | 1/US1 | Action tables, scoring, keys, sync, `closed_by_user`, read path, account deletion for the new user-id columns | — | — | `list_actions`, `get_action` |
| A2 | 1/US1, US9 base | Status, edit and create, source write-through, assignees, **baseline rows and the `impactCapture` job** (before-values only, no checkpoint code), and a small baseline reader: `get_action` (A2) and `getGrowthAction` (A3) return `baseline: { doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample }] } \| null`, so the job has a consumer and US9 scenario 1 is checkable in stage 1. After-values, `measured` and `ImpactService` come in D1. | A1 | — | `create_action`, `update_action` |
| A3 | 1/US1 | Actions UI (Review, Tasks, Issues), export, nav entry, dismiss/done on the Content list | A2 | — | — |
| A4 | 1/US2 | Next steps per type, technical and schema re-check, indexing confirmation | A3 | — | `run_action_step` |
| A5 | 1/US3 | Cited pages, classification, page check, Outreach proposals and draft | A4 | — | — |
| F0 | pre-run for FR-405 | Method document and comparison script, no run | — | — | — |
| F1 | 3/US8 storage | `ai_fan_out_queries` and parsing under current settings. **Can ship any time; early is better, because history starts here.** | — | — | — |
| B0 | pre-US5 | T560 fix | — | — | — |
| B1 | 2/US4 | Analysis tables, job, service, candidates, model text (off until the call bound is measured; B1 to B3 ship with rule text only) | A5 | — | `run_growth_analysis`, `get_growth_analysis` |
| B2 | 2/US4 | Analysis UI | B1, A3 | — | — |
| B3 | 2/US5 | AI Agent nav, conversation from an analysis, suggestions, approvals, prompt rules. Approval before existing paid chat jobs and `mark_schema_deployed`, rename to AI Agent, beta gate removed. B3 also checks whether `save_ai_visibility_tracker`, `complete_ai_research_setup`, `run_ai_readiness_audit`, `check_schema_markup`, `load_source_domain_metrics`, `create_rank_tracker` and `add_rank_tracking_keywords` start or schedule paid work; any that does gets the same approval, and the user is told | B0, B2 | — | — (existing tools added to chat) |
| C1 | 3/US6 | Topic tables, build job, rule and model grouping, scoring, topic brief (read only). **C1 is usable over MCP only; C2 adds the app. This is intended:** the MCP tools are the consumers of the service, and the estimate, `maxCostUsd` and cap rules are complete in C1. | A2 | — | `build_content_topics`, `get_content_topics` |
| C2 | 3/US6 | Topics UI, decisions | C1 | — | `update_content_topic` |
| C3 | 3/US7 | Plan, calendar, saving the brief as a version and opening the wizard, Overview | C2, A4 | — | `get_content_plan` |
| F2 | 3/US8 | Fan-out page, export, add to plan | F1, C2 | None for the PR. One real response before it is announced | `get_fan_out_queries`, `add_fan_out_query` |
| D1 | 4/US9 | Checkpoints (steps 4 and 5 of `impactCapture`), after-values, `measured`, `ImpactService`, Impact view | A2, A3 | — | `get_action_impact` |
| D2 | 4/US10 | Schedule, indicator, default cap | B2, the measured call bound, cost measured on 2–3 projects | D-5: default analysis cap | `set_growth_analysis_schedule` |

Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

Plugin version bumps: A1, A2, A4, B1, C1, C2, C3, F2, D1 and D2 get one patch each. A3, A5, F0, F1, B0, B2 and B3 get none.

The small edit to `analysisCandidates.ts` (T113) ships with the later of B1 and C2. The fan-out read in `topicBuild` (T134) ships in F2, so C1 does not depend on F1. After A5, the groups B, C and F1 can run in parallel worktrees. On rebase, drop and regenerate migrations.

## Implementation task order (seed for /speckit-tasks)

Stage 1 and the first extractions. Each task is one builder. Stages 2–4 follow the delivery table above.

| Task | Work | Depends on |
|---|---|---|
| T1 | Schema + pg mirror + barrels + parity + migrations for A1, account deletion for the new user-id columns | — |
| T2 | `growth-scoring.ts` and `action-keys.ts` with tests | — |
| T3 | `closed_by_user` behaviour in ContentRepository, with tests | T1 |
| T4 | Schema job `dismissed → resolved`, with test | — |
| T5 | `importFindings` + import repository | T1, T2 |
| T6 | `GrowthActionRepository`, `upsertCandidates`, `syncActions`, with state-table tests | T3, T4, T5 |
| T7 | Read MCP tools, plugin bump, daily sync | T6 |
| T8 | `changeStatus`, write-through, create/edit, assignees | T6 |
| T9 | Baselines and `impactCapture` | T8 |
| T10 | Write MCP tools, bump | T8 |
| T11 | Server functions, `queries.ts`, route, nav | T8 |
| T12 | Review and Tasks UI | T11 |
| T13 | Issues UI | T11 |
| T14 | Action sheet and form | T11 |
| T15 | Content list dismiss/done | T8 |
| T16 | `buildCrawledPage` extraction | — |
| T17 | `actionRecheck` and takeover | T8, T16 |
| T18 | `startActionContent` and indexing step | T8 |
| T19 | Next-step UI and `run_action_step` | T14, T17, T18 |
| T20 | Cited-page tables and classification | T6 |
| T21 | `citedPageCheck` job and workflow hook | T20 |
| T22 | Outreach draft and sources UI | T14, T21 |
| T23 | F1 fan-out storage | — |
| T24 | B0 (T560) | — |
| T25 | F0: `docs/maintainers/fan-out-comparability.md` and `scripts/fan-out-comparability.ts` with dry run and $1.25 hard limit, no live run | — |

Shared names for all later tasks: the table and enum names in `data-model.md`, the job kinds `actionRecheck`, `citedPageCheck`, `impactCapture`, `growthAnalysis` and `topicBuild`, the function and tool names in `contracts/`, the PR ids above, and the research ids R1–R23. UI names are **Actions** (Review, Tasks, Issues, Analysis, Impact), **AI Agent**, and **Content** (Overview, Topics, Plan, Library). Say "action", not "task item". The table prefix is `growth_`; "SAM" stays only in code identifiers.

## Requirement traceability

| FR | Design |
|---|---|
| 001 | Project context, `project_id` everywhere, R11 |
| 002 | R7–R9, R12, R15: every model step has a rule fallback or a named gap |
| 003 | R8, R14, `withResearchAdmission`, metered client |
| 004 | Full filtered lists, DataTable, `exportRows` |
| 005 | Nullable values, `provenance`, R14 |
| 006 | R8 (buys nothing), R14 cache |
| 007 | `observed_at`, `from_date`, `fetched_at`, `search_from/to` |
| 101 | B1 manual, D2 schedule |
| 102 | R8 estimate and cap, R20 |
| 103 | Partial unique index, `interrupted`, resume (R8) |
| 104 | Evidence gate (R8) |
| 105 | `growth_analysis_inputs` |
| 106 | R9 |
| 107 | R6 return rule, R4 source changes |
| 110 | R8 candidate list, R1 keys |
| 111, 112 | R6, stored factors, `small_sample` |
| 113 | `maxNew: 10`, `top_step` |
| 114 | Job + `growth_analyses` |
| 115, 116 | R19 |
| 201 | `growth_actions` |
| 202 | `changeGrowthActionStatus` counts |
| 203 | `text_edited_at`, `rating_edited_at` |
| 204 | R1, R4 |
| 205 | `confirmed`, `confirm`, `maxCostUsd`, `needsApproval`; existing paid chat tools use `needsApproval`; existing MCP tools unchanged |
| 206 | MCP table by stage |
| 207 | R10, SET NULL foreign keys |
| 210 | R4 |
| 211 | R3, `growth_action_events` |
| 212 | R4 effects |
| 213 | R1 table |
| 214 | R5, `getGrowthIssues` |
| 215 | R7 |
| 216 | R7 re-check |
| 217, 218, 219 | R12 |
| 220 | R13, A2 |
| 221 | Review order by opportunity, then score, within themes; no limit on imports |
| 301, 302, 303 | R14, content tables, market in the response |
| 304 | R15, R16 |
| 305 | R16, `content_topics.action_id` unique, R1 keys |
| 306 | `buildTopicBrief` |
| 307 | R14 |
| 308 | Shared service for app, CSV and MCP |
| 310 | R15 sources; each is optional |
| 311 | R15 |
| 312 | R15 recommendation, cannibalization, `refreshTopicSearchData` |
| 313 | R15 score |
| 314 | R16 |
| 315 | Content tabs, derived status |
| 401–404, 406 | R17 |
| 405 | R18 |
| 501–504 | R13 |
| 505 | R20 |

| SC | How it is met or checked |
|---|---|
| 001 | Review opens on synced findings with a one-click keep (quickstart US1) |
| 002 | Computed from events; `no_longer_applies` excluded |
| 003 | Evidence gate plus finding evidence on every import; tested |
| 004 | Events |
| 005 | `content_keyword_sources` is mandatory on save |
| 006 | Three window lengths, low minimums, stored statuses |
| 007 | Unique keys, repeated-sync test |
| 008 | No model import in the sync, list or status path; tested with no key. The journey includes neither the Outreach draft nor article generation, the only opt-in model calls in stage 1 |
| 009 | Confirmation and cap tests |
| 010 | Nullable values and "no data" cells |
| 011 | Pure scoring, UTC-day windows, rerun test |
| 012 | MCP journey |

SC-002, 004 and 006 can be read with SQL on the events and measurement tables. No new analytics screen is planned.

## Spec changes (approved 2026-12-03)

All 14 were approved and are in `spec.md`. The list records why each change was needed.

1. **FR-211 is stricter than scenario 1.3.** Marking a proposal done at its source, or completing a kept task directly, skips steps. Resolution: allow open → done and proposed → done via the source; one event is recorded. The design follows this resolution (R3).
2. **FR-211 forbids dismissing an in-progress action**, but a source can be dismissed while work is in progress. Resolution: allow `in_progress → dismissed`. The design follows this resolution (R3).
3. **"No longer applies" has no status**, and FR-211 says reopened actions go to `open` while FR-107 speaks of "return". Resolution: add `no_longer_applies`. A system return goes to Review (`proposed`); a user reopen of a done, measured or dismissed action goes to `open`. The design follows this resolution (R3).
4. **FR-212 vs content recommendations.** Creating a brief closes the `write` recommendation, so a literal reading completes the task before anything is published. Resolution: for Content, "resolved" means published. A recommendation withdrawn without being solved never completes a kept action. The design follows this resolution (R4).
5. **FR-210, "done is passed to the source"** has no existing write path for content recommendations, and the Content page has no dismiss button. Resolution: A1 and A3 add both. The design follows this resolution (R4, delivery table).
6. **Schema done vs the existing "mark deployed"**, which starts a check. Resolution: done records "deployed, awaiting re-check" and the check is a separate confirmed step. The design follows this resolution (R4, R7).
7. **Assumption "fan-out availability must be confirmed with a real response before planning"** conflicts with the no-paid-call rule. Resolution: change it to "before F2 is announced". The design holds either way. The design follows this resolution (R17).
8. **FR-220 vs the Search Console lag.** Resolution: page values are provisional for 3 days, then final. The design follows this resolution (R13).
9. **FR-110 "wrong brand facts"** exist only after a brand analysis, which needs a model key. Resolution: use stored results; otherwise list brand analysis as missing data. The design follows this resolution (R8).
10. **FR-111 "project goal"** is free text. Resolution: key pages act as the structured goal signal. The design follows this resolution (R6).
11. **FR-217** merges "other" and "unknown". Resolution: two stored values, one label. The design follows this resolution (R12).
12. **FR-404 "add to the content plan"** is unclear: topic or calendar? Resolution: add as a topic; the calendar follows on accept. The design follows this resolution (R17).
13. **SC-009 "0 beyond the cap".** A model call's exact cost is known only afterwards. Resolution: a measured upper bound per call, with the job stopping after any overrun. The design follows this resolution (R8).
14. **The return rule covers dismissed actions only.** Resolution: a resolved problem that comes back on a done or measured action reopens it to `open` with the reason. The design follows this resolution (R3, R6).

## User decisions

D-1 to D-4 were approved on 2026-12-03 as recommended. The D-4 run was then dropped by the user the same day (T210). D-5 is open.

| ID | Decision | Outcome | Status | Blocks |
|---|---|---|---|---|
| D-1 | Existing chat tools that start paid jobs (`run_site_audit`, `run_ai_visibility_check`, `run_rank_tracker`, `run_brand_analysis`, `set_ai_visibility_schedule`, `research_ai_visibility_prompts`) run without confirmation today, and B3 puts the chat in the main navigation. | These and `mark_schema_deployed` require approval. Small metered lookups stay as they are. B3 checks seven more chat tools (see the B3 row). | approved | — |
| D-2 | Existing MCP tools (`submit_indexnow_urls`, `request_content_indexing`, `generate_article`, `optimize_content`) have no confirmation input. | They stay as they are. Confirmation applies to the new `run_action_step` and the paid new tools. A separate PR can add it to the existing tools if wanted. | approved | — |
| D-3 | AI Agent naming and the beta gate. | Visible "SAM" becomes "AI Agent", the gate is dropped, the `/sam` URL keeps working. | approved | — |
| D-4 | The fan-out comparison run (approved as a spend of about $1.20 raw, then dropped by the user on 2026-12-03 before any call; the plan was 302 calls for $1.208 including a 2-call paired probe, with a hard limit of $1.25 raw; see research.md R18). | Approved 2026-12-03 as a spend, then dropped by the user the same day (T210), because the approved size would almost always read "not proven". It is not part of any PR. Fan-out queries are stored under the current settings (F1), and collection settings stay unchanged (FR-405). It may be revisited once real answers show how many queries are returned; any new run needs a new approval. The one real response is needed before F2 is announced. | approved as a spend, then dropped by the user on 2026-12-03 (T210) | — |
| D-5 | Default analysis cap. | Set it after measuring 2–3 projects. | open | D2 |

Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

## Risks

- **Fan-out fields are unverified.** Parse tolerantly and label "not collected". Never change settings without the gate.
- **Sync correctness.** It is the riskiest code. Cover it with state-table tests on the real test database.
- **False "brand missing" in outreach.** Pages can be truncated, rendered with JavaScript or paginated. Unreadable or truncated pages never produce a proposal, and the check date is always shown.
- **Model-call price.** The per-call bound is null until the user has measured it, right after B1 (T170). Until then no analysis makes a model call, even with a key. The job stops after any call that exceeds it, so at most one call can overrun.
- **Think approval flow.** Run a short spike in B3. Fallback: no write tool and no paid-job tool in the chat. The chat links to the app, which asks for confirmation; a new action is prefilled there. The user is told before B3 merges.
- **Cron scale on hosted.** Daily sync covers projects with a non-proposed, non-`no_longer_applies` action, ordered by oldest `actions_synced_at`, within a 60 s budget.
- **Search Console lag.** Before-values are provisional until 3 days after completion.
- **Two grouping modes give different topics.** The mode is stored and labelled. User decisions survive both.

To verify early: the Think approval flow; whether the model accepts a history starting with an assistant message; the chat error body shape; single-organization behaviour in Cloudflare Access mode; the scraper's `fan_out_queries` field.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| `growth_action_sources` separate from actions | One action can have several findings, and foreign keys with SET NULL survive deletion | A single `source_id` column cannot merge sources or show "removed" |
| `last_event_id` guard | A D1 batch cannot roll back on zero affected rows | Read-then-write loses history in races |
| `closed_by_user` on `content_recommendations` | Without it, refresh reopens what the user closed | Filtering in the UI leaves two truths |
| Merged topics kept as rows | Existing action links must survive a merge | Deleting the row breaks the FR-305 links |
| `content_topics.merged_into_topic_id` (and `growth_actions.last_event_id`) are plain ids with no foreign key | The Every App move inserts in rowid order and the Postgres copy reads in primary-key order, with no deferred checks. Neither guarantees that a merge target comes first, so a foreign key would fail. Topics are deleted only with their project, so the id cannot dangle | A self-referencing foreign key fails in the Every App move (one row per statement, in rowid order) and in the Postgres copy (primary-key order, across batches) |
