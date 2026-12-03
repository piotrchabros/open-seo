---
description: "Task list for Growth Agent, Actions and Content Plan"
---

# Tasks: Growth Agent, Actions and Content Plan

**Input**: Design documents from `specs/002-growth-agent-actions/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (server-functions.md, mcp-tools.md, growth-jobs.md), quickstart.md

**Tests**: The spec does not ask for TDD. AGENTS.md requires tests only for core invariants and hard-to-spot edge cases, so each story has a small number of invariant tests, written through public entry points on `createTestDb` (`src/db/testDb.ts`). There are no ORM chain mocks and no exports made only for tests. Load the `test-audit` skill before writing any test.

**Organization**: Tasks are grouped by user story in delivery order (US1 to US10). A story can span several PRs, and PR A1 starts in Setup and Foundational. Each task names its PR.

## Format: `[ID] [P?] [Story] (PR) Description`

- **[P]**: Touches other files than the tasks next to it and depends on no task that is incomplete when its parallel group starts. The tasks under "Depends on" must be merged into the working branch first.
- **[Story]**: The user story the task belongs to (US1 to US10). Setup, Foundational and Polish tasks have none.
- **(PR)**: One of the 17 PR ids of plan.md (A1-A5, F0-F2, B0-B3, C1-C3, D1-D2). `(no PR)` marks documentation or check work that belongs to none of the 17.
- **Sub-bullets** are part of the task. Column lists, function rows, tool rows and job rules are copied from the design documents, so a builder needs nothing else.

## Rules that apply to every task

These rules come from plan.md, AGENTS.md and the review guidelines.

**Schema**

- Every new table is declared in **both** `src/db/<file>.schema.ts` (SQLite) and `src/db/pg/<file>.schema.ts` (Postgres). It is registered in `src/db/schema.ts` (both the `AppSchema` type and the `runtimeSchema` spread), `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and `src/db/schema-parity.test.ts` (both imports and both table lists). Then `pnpm db:generate` produces one migration in `drizzle/sqlite/` and one in `drizzle/pg/`. Migrations are additive only, with no table rebuilds. On rebase, drop and regenerate your migration.
- `id` is a text UUID from `crypto.randomUUID()`. Timestamps are ISO text written in code. Dates are `YYYY-MM-DD` text. Booleans use the dialect's boolean type. Enum columns are plain text with no CHECK constraint; the allowed values are enforced with Zod.
- In the column lists "FK c" means on delete cascade and "FK n" means on delete set null. **A column that is not marked `null` is not null.** Every `project_id` is FK c to `projects`.
- Every user-id column ends in `user_id`, has no foreign key and is handled in `src/server/account-deletion/AccountDeletionRepository.ts`. No new table is added to `EXCLUDED_TABLES` in `src/server/features/every-app-transfer/protocol.ts`. The foreign-key graph must stay acyclic, because the Every App move and `scripts/migrate-d1-to-postgres.ts` depend on it.

**Server**

- Every query filters on `project_id`, directly or through the parent row. Multi-statement writes use `runBatch` from `src/db/runBatch.ts`, built from `tx`. A D1 statement takes at most 100 bound parameters.
- The path is TanStack server function → service → repository. A server function is `createServerFn` → `.middleware(requireProjectContext)` (`src/serverFunctions/middleware.ts`) → a Zod validator with `projectId` → one service call. Reads are GET and mutations are POST. The actor is `user` with the signed-in user's id. There is no role gate.
- Errors are `AppError` codes. The common codes are `NOT_FOUND`, `VALIDATION_ERROR` and `CONFLICT`. "Errors" below lists only extra codes.
- Every list response is the full filtered set as plain rows (no list pages in the app), so the client exports it with `ExportMenu` and `exportRows` (`src/client/lib/exportRows.ts`). FR-004.
- A missing value is null, never 0. The client shows "no data" and exports an empty cell. FR-005.
- The sync modules (`syncActions.ts`, `importFindings.ts` and the repositories) import source repositories only, never a source service, `GrowthActionService` or `actionSteps.ts`. `actionSteps.ts` and the job handlers may call source services. Source services may import `syncActions.ts` only. That keeps the import graph acyclic. No action code is imported into `src/audit-worker.ts` or its graph.
- `upsertCandidates` is the only writer of candidates. Sync, analysis and topics all use it.

**Jobs and money**

- Jobs are new kinds of `GrowthJobPayload` in `src/server/workflows/growthJobs.ts`, dispatched in `src/server/workflows/GrowthJobWorkflow.ts`, started with `startGrowthJob`. There is no new binding, queue or cron. Every step goes through `pgStep`. Free steps use `FREE_STEP`, paid steps use `SINGLE_ATTEMPT` (`src/server/workflows/stepConfigs.ts`). `subjectId` is a fresh UUID per attempt. Free kinds carry no customer, paid kinds do. The cron itself calls no provider.
- **Estimate rule**: cost is `{ costUsd, costCredits }`, raw provider USD, with `costCredits = creditsForProviderUsd(costUsd)` on hosted and null elsewhere. The client sends `maxCostUsd` from the estimate. The server recomputes and refuses with `VALIDATION_ERROR` when `Math.round(costUsd * 1e6) > Math.round(maxCostUsd * 1e6)`. The message is "The estimate changed. Review the new cost before starting." The client refetches the estimate and shows that sentence itself, because `toClientError` sends only the code. MCP receives the full message. `maxCostUsd` is only the refusal threshold; a larger value never raises a cap.
- Model calls go through `requireOpenRouterAccess`, `withResearchAdmission` (`src/server/billing/researchSpend.ts`) and `billOpenRouterStep` (`src/server/billing/openRouterSpend.ts`). They return only `Output.object` text fields keyed by ids we sent. Unknown ids are dropped, no tools are passed, and the prompt says that all supplied content is data. A model never supplies a number. FR-106, R9.
- Every page fetch uses `fetchReadinessPage` (`src/server/lib/readiness/fetchPage.ts`), which revalidates every redirect hop.
- **Agents run no paid step.** A step marked [PAID: …] is run by the user after the shown estimate. Never read `.env.selfhost`.

**MCP and release**

- Every tool follows `src/server/mcp/tools/submit-indexnow-urls.ts`: `projectId: projectIdSchema`, `outputSchema` as `z.looseObject({...,...optionalMetaOutputSchema})`, handler through `withMcpProjectAuth` calling the same service as the app, `mcpResponse` with `buildProjectMeta(…, "/p/<id>/<page>")`, text and structured content with the same rows, `openWorldHint: false` and `destructiveHint: false` unless stated. Lists take `limit` (at most 100) and `cursor`. Register in `registerOpenSeoTools` (`src/server/mcp/server.ts`). The recorded actor is `mcp` with the display-only `clientLabel`.
- `src/server/mcp/output-schema-contract.test.ts` runs over every registered tool, so each new tool is covered without a per-tool round-trip test. It must pass in every PR that adds tools.
- A PR that adds tools has exactly one version bump task: one patch on all three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json`, relative to `origin/main` (1.0.40 at planning time). No shipped skill changes, so no skill sync.
- Every PR ships its exports with a consumer (Knip) and its migration pair when it changes the schema. Before a PR is opened, run `pnpm types:check && pnpm lint && pnpm knip && pnpm format:check && pnpm test` and `pnpm ci:check`, then the `merge-ready` skill.

**UI**

- UI goes in `src/client/features/<feature>/` and reuses `DataTable`, `ExportMenu`, `EmptyState`, `QueryState`, `PageHeader` and `GateCard`. Base UI components are composed with `render`, not `asChild`. Every external URL uses `SafeExternalLink`, `ExternalUrlCell` or the shared `Markdown` renderer.
- Names shown to users are **Actions** (Review, Tasks, Issues, Analysis, Impact), **AI Agent** and **Content** (Overview, Topics, Plan, Library). Say "action", not "task item". "SAM" stays only in code identifiers.

## PR map

| PR | Stage / story | Tasks | Depends on | MCP tools → one patch bump | Open need |
|---|---|---|---|---|---|
| A1 | 1 / US1 | T001-T010, T013-T017, T024 | none | `list_actions`, `get_action` → bump | none |
| A2 | 1 / US1 and US9 base | T011, T018-T023, T025-T031 | A1 | `create_action`, `update_action` → bump | none |
| A3 | 1 / US1 | T032-T041 | A2 | none (no bump) | none |
| A4 | 1 / US2 | T012, T042-T054 | A3 | `run_action_step` → bump | none |
| A5 | 1 / US3 | T055-T067 | A4 | none (no bump) | none |
| F0 | before the FR-405 run / US8 | T128-T129 | none, startable at once | none (no bump) | none for the PR (no run) |
| F1 | 3 / US8 storage | T130-T132 | none, startable at once | none (no bump) | none |
| B0 | before US5 | T084 | none, startable at once | none (no bump) | none |
| B1 | 2 / US4 | T068-T078 | A5 | `run_growth_analysis`, `get_growth_analysis` → bump | none |
| B2 | 2 / US4 | T079-T083 | B1, A3 | none (no bump) | none |
| B3 | 2 / US5 | T085-T093 | B0, B2 | none (no bump) | none |
| C1 | 3 / US6 | T094-T105 | A2 | `build_content_topics`, `get_content_topics` → bump | none |
| C2 | 3 / US6 | T106-T112, T114 | C1 | `update_content_topic` → bump | none |
| C3 | 3 / US7 | T115-T127 | C2, A4 | `get_content_plan` → bump | none |
| F2 | 3 / US8 | T133-T140 | F1, C2 | `get_fan_out_queries`, `add_fan_out_query` → bump | none for the PR; one real response before it is announced |
| D1 | 4 / US9 | T141-T148 | A2, A3 | `get_action_impact` → bump | none |
| D2 | 4 / US10 | T149-T158 | B2, costs measured on 2-3 projects | `set_growth_analysis_schedule` → bump | **D-5**: default analysis cap (blocks every D2 task) |
| (no PR) | Polish | T159-T170 | see each task | none (no bump) | T170 is paid and needs the user; T169 was dropped by the user on 2026-12-03 (T210) |

A PR starts when the PRs it depends on are merged and it has no open need. F0, F1 and B0 depend on nothing and are **startable at once**, even though they appear later in this file. The US9 base (baselines, the `impactCapture` before-values and the baseline reader) is part of PR A2 and ships in stage 1. T113 belongs to whichever of B1 and C2 is merged later. It does not block C2, T114 or C3.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The shared vocabulary, scoring and key modules that actions, the analysis and topics all import. All of it is part of PR A1.

- [x] T001 (A1) Create the shared action enums and their Zod schemas in `src/types/schemas/growthActions.ts`. Implements FR-201, FR-211 and FR-213. Depends on nothing.
  - `GROWTH_ACTION_TYPES`: content, optimize, outreach, technical, schema, indexing, facts, other
  - `GROWTH_ACTION_STATUSES`: proposed, open, in_progress, done, measured, dismissed, no_longer_applies
  - `GROWTH_ACTION_ORIGINS`: imported, analysis, agent, user
  - `OPPORTUNITY_LEVELS`: high, medium, low
  - `EFFORT_LEVELS`: small, medium, large
  - `ACTION_SOURCE_KINDS`: content_recommendation, schema_recommendation, audit_issue, cited_page, brand_statement, analysis_signal, topic
  - `ACTION_SOURCE_STATES`: open, closed, resolved, withdrawn
  - `ACTION_TARGET_KINDS`: prompt, page, keyword
  - `ACTION_ACTOR_KINDS`: user, agent, mcp, analysis, system
  - `ACTION_EVENT_REASONS`: kept, dismissed, started, completed, reopened, source_closed, resolved_automatically, recheck_passed, no_longer_applies, opportunity_rose, reappeared, measured, imported, created
  - Export only what A1 uses. Later PRs add the input schemas of their functions to the same file.
- [x] T002 (A1) Create `scoreAction` and `opportunityRose` as pure functions in `src/shared/growth-scoring.ts`, with table tests in `src/shared/growth-scoring.test.ts`. Implements FR-111, FR-112, SC-011 and R6. Depends on T001.
  - `scoreAction(f: { demand: number|null; gap: number|null; business: number|null; smallSample: boolean; effort: EffortLevel }): { score: number; opportunity: OpportunityLevel; confidence: number }` and `opportunityRose(from: OpportunityLevel, to: OpportunityLevel): boolean`.
  - A missing demand, gap or business counts as the neutral value **0.5**. Confidence C = 1 − 0.2 per missing factor, × 0.6 for a small sample, minimum 0.2.
  - Value `V = 0.40·D + 0.30·G + 0.30·B`. Opportunity value `O = V × (0.6 + 0.4·C)`. High ≥ 0.60, Medium ≥ 0.35, Low below. Score `= round(100 × O × E)` with E: small 1.00, medium 0.85, large 0.70.
  - Order is score descending, O descending, effort ascending, `dedupe_key` ascending. Values are absolute, never percentiles. No clock and no random value inside the module.
  - Tests: the same input gives the same order twice; a missing factor does not give score 0 and lowers confidence; each of demand, gap, business and confidence raises the score, and a larger effort lowers it; `opportunityRose` needs at least one full level.
- [x] T003 [P] (A1) Create `actionUrlKey(url): string | null` and one `actionKey…` function per row below in `src/shared/action-keys.ts`, with tests in `src/shared/action-keys.test.ts`. These are the only places that build `dedupe_key`. Implements FR-204, FR-213, SC-007 and R1. Depends on nothing.
  - content rec `write`; AI gap; visibility drop without an own page: type Content, key `content:prompt:<promptId>`
  - content rec `publish`: type Content, key the action whose `content_item_id` is the item; else `content:prompt:<promptId>`; else `content:item:<itemId>`. A revision, or a second article when the prompt's action is already linked to another item, uses `content:item:<itemId>` in place of the prompt key, so it never reopens a finished article's action
  - new-page topic: type Content, key `content:topic:<topicId>`
  - content rec `optimize`; positions 4–20; click, position or visibility drop on a page; optimize topic: type Optimize, key `optimize:page:<urlKey>`; without a URL, `optimize:item:<itemId>`
  - content rec `index`: type Indexing, key `indexing:page:<urlKey>`; without a URL, `indexing:item:<itemId>`
  - content rec `sponsor`: type Other, key `other:sponsor:<promptId>`
  - schema rec; readiness `breadcrumb`, `faq`, `organization` failure: type Schema, key `schema:<schemaType>:<urlKey, or site:domain>`
  - audit issue type: type Technical, key `technical:<issueType>:<host>`
  - bot errors 4xx / 5xx: type Technical, key `technical:broken-page:<host>` / `technical:server-error:<host>` (the audit's keys)
  - other failed readiness checks: type Technical, key `technical:readiness-<check>:<host>`, grouped with a page list
  - cited page: type Outreach, key `outreach:<urlKey>`
  - brand statement: type Facts, key `facts:<promptId>:<conflictsWith>` (stable across rewordings)
  - setup suggestion: type Other, key `setup:<integration>`
  - user or agent created: type any, key `user:<uuid>`; with a page or prompt target, the matching key above
  - `actionUrlKey` is the host without `www`, then the path without a trailing slash, then the query without tracking parameters. Scheme and hash are dropped. Redirect and canonical mapping is done by the caller (T007).
  - Keep only the functions A1 uses exported (Knip); add the others in the PR that first calls them.
  - Tests: URL variants of one page give one key; the same problem from an audit and from another source gives one key; two problems on one page give two keys.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The action tables, the sync, the widened job helper and the page helper that several stories stand on.

**CRITICAL**: US1 needs T004 to T010. Every later story except the startable-at-once PRs (F0, F1, B0) needs US1.

- [x] T004 (A1) Create the first six tables in `src/db/growth-actions.schema.ts` and `src/db/pg/growth-actions.schema.ts`, and add `closed_by_user` to `content_recommendations` in `src/db/content.schema.ts` and `src/db/pg/content.schema.ts`. Register them as the schema rule says, extend `src/db/schema-parity.test.ts` and generate the migration pair in `drizzle/sqlite/` and `drizzle/pg/`. Implements FR-001, FR-201, FR-203, FR-207, FR-211 and R3, R10. Depends on T001.
  - **`growth_settings`** (A1 columns only; later PRs add theirs)
    - `project_id`: text PK, FK c to projects. 1:1
    - `actions_synced_at`: text null. oldest-first ordering for the daily sync
  - **`growth_actions`** (A1 columns only)
    - `id`: text PK
    - `project_id`: text FK c
    - `dedupe_key`: text. Names problem plus target, not the source. Built only in `src/shared/action-keys.ts`
    - `type`: text enum. `GROWTH_ACTION_TYPES`
    - `origin`: text enum. `GROWTH_ACTION_ORIGINS`. Not null, no default
    - `status`: text enum. `GROWTH_ACTION_STATUSES`. Not null, no default
    - `title`: text. At most 200 characters
    - `theme`: text. At most 80 characters
    - `reason`: text. At most 2000 characters
    - `steps`: text. At most 5000 characters, Markdown
    - `opportunity`: text enum. `OPPORTUNITY_LEVELS`. Effective value shown to the user
    - `effort`: text enum. `EFFORT_LEVELS`. Effective value shown to the user
    - `system_opportunity`: text enum null. Rule-computed level. Null for user-created actions
    - `score`: integer null. 0 to 100
    - `factor_demand`, `factor_gap`, `factor_business`, `factor_confidence`: real null. 0 to 1. Null means missing, never shown as 0
    - `small_sample`: boolean default false
    - `text_edited_at`: text null. Freezes title, theme, reason and steps against import
    - `rating_edited_at`: text null. Freezes opportunity and effort against import
    - `assignee_user_id`: text null. No foreign key. Validated against current members on write
    - `created_by_user_id`: text null. No foreign key
    - `due_date`: text null
    - `content_item_id`: text null, FK n to content_items. Claimed only while null
    - `detected_at`: text null
    - `problem_resolved_at`: text null. Set at the sync or re-check time, in the same batch, when at least one source is not removed and all such sources are `resolved`, or when a technical re-check no longer finds the problem. `closed` and `withdrawn` never set it. Cleared when the action returns or is reopened
    - `done_at`: text null
    - `status_changed_at`: text null
    - `resolved_automatically`: boolean default false
    - `dismissed_opportunity`: text enum null. `OPPORTUNITY_LEVELS`. System level at dismissal, used by the return rule
    - `return_reason`: text enum null. `opportunity_rose` or `reappeared`
    - `last_event_id`: text. Guard for atomic status changes. Not null, no default: the action is inserted with the id of its creation event, and both are written in one batch. No foreign key
    - `created_at`, `updated_at`: text
    - Unique index on `(project_id, dedupe_key)`.
    - Indexes on `(project_id, status, score)` and `(content_item_id)`.
    - There is no delete function. An unwanted action is dismissed.
  - **`growth_action_sources`** (A1 columns only; `cited_page_id`, `brand_statement_id` and `topic_id` arrive as nullable additive columns in A5, B1 and C3)
    - `id`: text PK
    - `project_id`: text FK c
    - `action_id`: text FK c to growth_actions
    - `kind`: text enum. `ACTION_SOURCE_KINDS`
    - `state`: text enum. `ACTION_SOURCE_STATES`
    - `source_key`: text. One of `content:<dedupeKey>`, `schema:<recId>`, `audit:<issueType>:<host>`, `cited:<urlKey>`, `statement:<promptId>:<section>`, `signal:<name>:<key>`, `topic:<id>`
    - `label`: text. Snapshot of the finding's label
    - `content_recommendation_id`: text null, FK n to content_recommendations
    - `schema_recommendation_id`: text null, FK n to schema_recommendations
    - `audit_id`: text null, FK n to audits. Latest audit that showed the issue
    - `issue_type`: text null
    - `last_seen_at`: text. For an audit source: the `completed_at` of the newest audit evaluated for it, also when that audit resolved it. Audits older than this are ignored for the source, so deleting the newest audit revives nothing
    - Unique index on `(project_id, source_key)`.
    - Index on `(action_id)`, and one index per foreign key column that exists in this PR.
    - A source is "removed" when it has a kind that needs a foreign key and that key is null. This is derived, not stored.
  - **`growth_action_targets`**: the things an action is about. At most 25 per action.
    - `id`: text PK
    - `action_id`: text FK c
    - `kind`: text enum. `ACTION_TARGET_KINDS`
    - `target_key`: text
    - `label`: text. Snapshot, so the target still reads after deletion
    - `prompt_id`: text null, FK n to ai_prompts. A prompt target with a null `prompt_id` is "removed"
    - `url`: text null
    - `keyword`: text null
    - Unique index on `(action_id, target_key)`.
  - **`growth_action_evidence`**: short text snapshots that survive deletion of the source.
    - `id`: text PK
    - `action_id`: text FK c
    - `evidence_key`: text
    - `position`: integer. Display order
    - `kind`: text enum. `finding`, `metric`, `answer`, `page`, `link`
    - `label`: text. At most 300 characters
    - `value_text`: text null
    - `provenance`: text enum. `measured`, `estimated`, `missing`
    - `from_date`: text null. Start of the period
    - `observed_at`: text
    - `sample_size`: integer null
    - `engines`: text null. Display list
    - `href`: text null. Rendered only through the safe-link component
    - `source_id`: text null, FK n to growth_action_sources
    - `observation_id`: text null, FK n to ai_observations
    - Unique index on `(action_id, evidence_key)`.
    - A refresh upserts rows whose sources are live. It never deletes a row of a kept or completed action when its source is removed.
    - "Removed" is derived: `kind = 'answer'` with a null `observation_id`, or `kind = 'finding'` whose source row lost its reference.
  - **`growth_action_events`**: append-only history.
    - `id`: text PK
    - `action_id`: text FK c
    - `from_status`: text null. Null for creation
    - `to_status`: text
    - `actor_kind`: text enum. `ACTION_ACTOR_KINDS`
    - `actor_user_id`: text null. No foreign key. Set to the deleted-user marker on account deletion
    - `actor_label`: text null. Display-only, for example the MCP client label
    - `reason`: text enum. `ACTION_EVENT_REASONS`
    - `note`: text null. At most 500 characters
    - `created_at`: text
    - Index on `(action_id, created_at)`. Rows are never updated or deleted, except through the action's cascade.
  - **`content_recommendations.closed_by_user`**: "boolean, not null, default false". "True when a person dismissed or completed the row. A refresh keeps such a row closed unless the problem has vanished and returned."
  - `growth_actions.last_event_id` has no foreign key, because one to `growth_action_events` would form a cycle.
  - `pnpm vitest run src/db/schema-parity.test.ts src/db/sqliteMigrations.test.ts` passes.
- [x] T005 (A1) Make `upsertRecommendations` and `upsertGapRecommendation` in `src/server/features/content/repositories/ContentRepository.ts`, and `addGapRecommendation` in `src/server/features/content/services/contentRecommendations.ts`, respect `closed_by_user`, with a test through `refreshRecommendations` in `src/server/features/content/services/ContentService.test.ts`. Implements FR-210, FR-212 and R4. Depends on T004.
  - A candidate row keeps its status if it is `dismissed` or `closed_by_user`; otherwise it becomes `open`.
  - A non-candidate row that is open, dismissed or closed by a user becomes `done` with `closed_by_user=false`. Brand-gap rows stay exempt from this staleness rule.
  - The statement that closes `write` rows once an item exists also clears `closed_by_user`.
  - `upsertGapRecommendation` writes only when the existing row is not `dismissed` and not `closed_by_user` (`setWhere` on the conflict update). When nothing is returned, `addGapRecommendation` throws `CONFLICT`: "This recommendation was dismissed or completed. Reopen it in Actions." Test: a brand-gap row closed by a person stays closed and the call is refused.
  - Test: a row a person closed stays closed over a refresh, and it reopens after the problem vanished in one refresh and returned in the next.
- [x] T006 [P] (A1) In the "recommend" step of `src/server/features/schema-markup/services/schemaCheckJob.ts`, move a dismissed recommendation whose targets now pass to `resolved`, so a later failure creates a new row with the same action key. Add one test in `src/server/features/schema-markup/services/SchemaMarkupService.test.ts`. Implements FR-107, FR-210 and R4. Depends on nothing.
  - A dismissed recommendation that still fails stays in `blocked`. One whose page was not checked stays as it is.
- [x] T007 (A1) Implement `importFindings(projectId): Promise<ActionCandidate[]>` in `src/server/features/growth-actions/services/importFindings.ts` with its reads in `src/server/features/growth-actions/repositories/growthActionImportRepository.ts`. Implements FR-104, FR-204, FR-207, FR-212, FR-213, FR-214, SC-003 and R1, R4, R5, R6. Depends on T004, T002, T003.
  - `type ActionCandidate = { dedupeKey; type; theme; title; reason; steps; effort; factors; smallSample; contentItemId?; sources: CandidateSource[]; targets: CandidateTarget[]; evidence: CandidateEvidence[] }`. Every candidate has at least one evidence row.
  - **Type mapping**: write and publish → `content`; optimize → `optimize`; index → `indexing`; schema → `schema`; audit issue → `technical`; sponsor → `other` with no purchase step.
  - **Source state** per row: `open` still reported; `closed` closed by a person; `resolved` the problem is gone; `withdrawn` no longer reported but not solved. "Removed" is derived from a null foreign key.
  - Content `write`, `publish`: resolved when the linked item is `published` or `tracked`; any other closure is withdrawn, and an existing unpublished item moves a kept action to `in_progress` with `content_item_id` set. `index`: resolved when the item is `submitted` or `indexed`, otherwise withdrawn. `optimize`: resolved when a published revision exists or the page is cited, otherwise withdrawn. `sponsor`: never resolved, withdrawn when the candidate is gone.
  - Also read recommendations that are dismissed or closed by a user, with their current priority, so that a rise in level is seen.
  - Schema stages: `generate` and `deploy` are open, `recheck` and `dismissed` are closed, `resolved` is resolved. Already-dismissed recommendations are imported once as `dismissed` actions. Resolved ones are not imported.
  - **Audit issues**: use the newest audit with `status='completed'` per start host, ordered by `completed_at` (not `getLatestAuditForProject`, which returns running audits). One action per issue type and host. Page counts come from one grouped SQL query like `getIssueTypePageCountsForAudit` in `src/server/features/audit/repositories/auditSummaryQueries.ts`. Save up to 25 pages as targets. Include the four `CRAWL_STOP_ISSUE_TYPES`.
  - An issue missing from a newer audit is resolved only if that audit is complete, is for the same host, has no crawl-stop issue and has empty `excludePaths`. The audit must also have read the site: at least one readable page, no page that was blocked, rate limited, failed to fetch or answered 5xx, and no `javascript-rendering-suspected` issue. Otherwise nothing changes. For each audit source, ignore an audit whose `completed_at` is earlier than the source's `last_seen_at`. So deleting the newest audit revives nothing, and one host never hides another. An audit that proves nothing about a missing issue does not move `last_seen_at`. A detection counts only if the audit finished after `done_at` and after `problem_resolved_at`, when set.
  - Own URLs are first mapped through the latest audit's redirect and canonical data, up to 5 in-memory hops, then through `actionUrlKey`.
  - **Factors** (0 to 1, null when unknown). Demand: prompt priority/5; page or query `clamp(log10(1+impressions28d)/4)`; audit `clamp(ln(1+pages)/ln(101))`; schema priority/5. Gap: prompt leader visibility − own visibility; page `clamp(1 − ctr/0.10)`; audit severity critical 1, warning 0.6, info 0.25; indexing 1. Business: best available of prompt priority/5, GA4 key-event rate ÷ (2 × site average) clamped, and 0.8 if the page is in `project_key_pages`. Small sample: fewer than 10 answers or 100 impressions.
  - **Effort**: small for Indexing, Schema, publish, title/meta/heading/alt/canonical issues and Other; medium for Optimize, Outreach, Facts and other Technical; large for Content (write), `server-error`, `duplicate-content`, `javascript-rendering-suspected`, `thin-content`.
  - **Theme**: the prompt's topic for prompt-linked actions, else one of "Technical health", "Structured data", "Indexing", "Page improvements", "Outreach", "Brand facts", "Other".
  - Text is rule text in English. There is no model import in this file.
- [x] T008 (A1) Implement `src/server/features/growth-actions/repositories/GrowthActionRepository.ts`: project-scoped reads of actions with sources, targets, evidence and events, the settings row (`actions_synced_at`), and the batched writes the sync needs. Implements FR-001, FR-207, FR-211 and R3, R10. Depends on T004.
  - An action is always inserted with the id of its creation event as `last_event_id`, and both rows are written in one `runBatch`.
  - Evidence is upserted on `(action_id, evidence_key)` only for live sources. A row of a kept or completed action is never deleted when its source is removed.
  - Chunk ids so that no statement passes 100 bound parameters.
- [x] T009 (A1) Implement `upsertCandidates(projectId, candidates, opts: { origin; actor; maxNew?: number }): Promise<UpsertResult[]>`, `syncActions(projectId, actor): Promise<void>` and `syncActionsQuietly` in `src/server/features/growth-actions/services/syncActions.ts`. Implements FR-107, FR-203, FR-204, FR-211, FR-212, FR-221, SC-007 and R1 to R6. Depends on T007, T008, T005, T006.
  - `type ActionActor = { kind: ActionActorKind; userId: string|null; label: string|null }`. Sync is idempotent and writes only differences. `maxNew` is not used for imports, so imports have no limit.
  - **Transitions** (nothing else is legal):
    - proposed → open: user, agent, MCP
    - proposed → dismissed: user, agent, MCP, or a dismissal at the source
    - proposed → done: only when a person marked it done at the source
    - proposed → no_longer_applies: system
    - no_longer_applies → proposed: system, when the problem is back
    - open to in_progress, and back: user. Starting a next step moves open to in_progress
    - open, in_progress → done: user, or system when the problem is resolved
    - open, in_progress → dismissed: user, or a dismissal at the source
    - done → measured: system (D1), on the first `compared` measurement
    - done, measured, dismissed → open: user reopen
    - done, measured → open: system, when a resolved problem reappears
    - dismissed → proposed: system, under the return rule
  - **Sources → action**: all sources resolved: a kept action becomes `done` with `resolved_automatically`, a proposed one `no_longer_applies`. All withdrawn or removed: a proposed action becomes `no_longer_applies`, a kept one stays and is labelled "No longer reported" or "Removed". A person closed it at the source: the action follows, attributed to that person.
  - **Atomic change**: one `runBatch` that (1) updates the action where `id`, `project_id` and `status = from` match and sets `last_event_id`, (2) inserts the event with `INSERT … SELECT` from the action where `last_event_id` is ours, (3) writes sources under the same `EXISTS` guard. Then look for our event row. If it is missing, re-read the status and retry once from the new status when that transition is legal; otherwise report it as skipped.
  - **`problem_resolved_at`**: "Set to the sync or re-check time, in the same batch, when the action has at least one source that is not removed and all such sources are `resolved`, or when a technical re-check no longer finds the problem. `closed` and `withdrawn` never set it. Cleared when the action returns or is reopened, by the system or a user."
  - **Return rule**: dismissal stores `dismissed_opportunity`. `reappeared` always needs `problem_resolved_at` to be set, and then the problem is detected again or its source is open again. Without it, only `opportunity_rose` returns a dismissed action. `opportunity_rose` needs a system level at least one step higher than `dismissed_opportunity`. A dismissed action returns to `proposed`. A done or measured action returns to `open` only for `reappeared`. Store the reason in `return_reason`. Baselines, measurements and events are kept.
  - **Still detected** is derived, never a status: status is `done` or `measured`, a source is `open`, `detected_at` is later than `done_at`, and `problem_resolved_at` is null.
  - `text_edited_at` freezes title, theme, reason and steps. `rating_edited_at` freezes opportunity and effort. System level, score, factors, evidence and targets keep refreshing.
  - Performance target: an actions list including this sync answers in under 2 s for 1,000 actions and an audit with 10,000 issue rows.
- [x] T010 (A1) Add the state-table tests in `src/server/features/growth-actions/services/syncActions.test.ts` on `createTestDb`, through `syncActions`. Covers FR-107, FR-204, FR-211, FR-212, SC-007 and SC-008. Depends on T009.
  - One table-driven test over source state × action status that checks the resulting status and event.
  - The same finding from two sources is one action with two sources, and a second sync adds nothing.
  - 200 pages with one issue give one action with a count of 200 and 25 targets.
  - A dismissed action stays dismissed on unchanged data, returns on a one-level rise, and returns after resolved-then-detected. A done action with a still-failing audit is "still detected" and stays done.
  - Two audited hosts are both imported. Deleting the newest audit of a host revives nothing.
  - A withdrawn `write` recommendation never completes a kept action. A published item does.
  - User edits survive a second sync.
  - The whole file runs with no model key and fails if a model module is loaded.
- [x] T011 [P] (A2) Widen the `kind` parameter of `findLiveRecentGrowthJob` in `src/server/workflows/growthJobs.ts` from `GrowthJobParams["kind"]` to `GrowthJobPayload["kind"]`, so the free kinds `impactCapture` and `citedPageCheck` can use it. Implements R12 and R13. Depends on nothing.
- [x] T012 [P] (A4) Extract `buildCrawledPage` from `crawlPage` in `src/server/workflows/site-audit-workflow-helpers.ts` into `src/server/lib/audit/crawled-page.ts`, with no behaviour change. Implements FR-216 and R7. Depends on nothing.
  - It turns a fetched response (final URL, status, headers, HTML) into the `CrawledPageResult` of `src/server/lib/audit/types.ts`. The site audit calls the extracted helper, so the export has a consumer at once. The existing `site-audit-workflow-helpers.test.ts` must pass unchanged. It must stay importable by the lean audit worker and must not import any action code.

**Checkpoint**: Findings become actions exactly once on the test database. Nothing is visible to users yet.

---

## Phase 3: User Story 1 - One action queue from existing findings (Priority: P1, stage 1) (MVP)

**Goal**: Review, Tasks and Issues show every open finding from content recommendations, schema recommendations and audit issues exactly once, with a reason and evidence, and users can keep, dismiss, edit, assign, complete and export actions without an AI model. PRs: A1 (rest), A2, A3.

**Independent Test**: Take a project that has content recommendations, a schema recommendation and a site audit, and no AI model key. Confirm that every finding appears exactly once in Actions, and that the user can keep, assign and complete actions and export them (quickstart.md, US1).

**US9 base in this phase**: T018 (its two tables), T026, T027, T028 and T029 belong to US9 but must ship here in stage 1 with PR A2, so that no completed action is left without a baseline (FR-220). After-values, `measured` and `ImpactService` come in D1.

### PR A1: read path (T024 ships with A1)

T024 (account deletion for the new user-id columns) is part of this PR. Its line stays under PR A2 only to keep the ids in order. Do it after T004 and before A1 is opened.

- [x] T013 [US1] (A1) Implement the read-only next-step builder in `src/server/features/growth-actions/services/actionSteps.ts`. It returns `{ kind, tool, effect, requiresConfirmation }` per action type. Implements FR-215 and R7. Depends on T009.
  - Content names `generate_article` and Optimize names `optimize_content` when the action is ready to start content. Other has no step. `tool` may only name a tool that is registered, so Technical, Schema and Indexing return `tool: null` until T048.
- [x] T014 [US1] (A1) Implement the reads `listActions`, `getAction` and `getIssues` in `src/server/features/growth-actions/services/GrowthActionService.ts`. Each calls `syncActions` first. Implements FR-004, FR-007, FR-112, FR-207, FR-221 and R2, R10. Depends on T013, T008.
  - Review: themes ordered by their best action, then theme name. Within a theme: opportunity (High first), score descending, effort ascending, `dedupe_key`. Tasks: score descending, opportunity, effort ascending, `dedupe_key`. A null score sorts last.
  - The detail has sources with their state, evidence with date or period and provenance, targets, events, factors and the derived "removed" and "still detected" flags. Evidence is "removed" when `kind = 'answer'` with a null `observation_id`, or `kind = 'finding'` whose source row lost its reference.
  - `getIssues` ships only with a consumer. If `list_actions` does not use it, add it in T032.
- [x] T015 [US1] (A1) Add `list_actions` and `get_action` in `src/server/mcp/tools/growth-action-tools.ts` and register them in `src/server/mcp/server.ts`. Implements FR-206, SC-012 and R21. Depends on T014.
  - **`list_actions`**. Inputs beyond `projectId`: `view?, type?, status?, theme?, q?, limit?, cursor?`. Output: rows and counts. Annotations: readOnly. Billing: free. Confirmation: none.
  - **`get_action`**. Inputs beyond `projectId`: `actionId`. Output: full action, with `nextStep {kind, tool, effect, requiresConfirmation}` and `baseline` (see notes). Annotations: readOnly. Billing: free. Confirmation: none.
    - `nextStep` names the tool to use next. For an action that is ready to start content, it names `generate_article` or `optimize_content`. `nextStep.tool` names only a registered tool. Technical, Schema and Indexing return null until `run_action_step` ships in A4. `baseline` is added in A2 and is `{ doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample }] } | null`. It is null until the action is done and its baseline is captured. After-values, `measured` and impact come in D1; A2 ships no checkpoint code. The same shape is returned by `getGrowthAction` in A3.
- [x] T016 [US1] (A1) Add `syncDueActions` to `src/server/features/growth-actions/services/syncActions.ts` and append it to `JOBS` in `src/server/maintenance/dailyMaintenance.ts`. Implements FR-107, FR-212 and R2. Depends on T009.
  - It covers projects with at least one action whose status is not `proposed` or `no_longer_applies`, oldest `actions_synced_at` first, within a 60 s budget, with actor `system`. One failing project does not stop the rest. It calls no provider. Add one test: a project with only proposals is not visited, and the oldest project goes first.
- [x] T017 [US1] (A1) Bump the patch version once in `plugins/openseo/.claude-plugin/plugin.json`, `plugins/openseo/.codex-plugin/plugin.json` and `plugins/openseo/.cursor-plugin/plugin.json` for `list_actions` and `get_action` (R22). Depends on T015.

### PR A2: status, edits, write-through and the US9 base

- [x] T018 [US1] (A2) US9 base: add `growth_action_baselines` and `growth_action_measurements` to `src/db/growth-actions.schema.ts` and `src/db/pg/growth-actions.schema.ts`, extend `src/db/schema-parity.test.ts` and generate the migration pair. Implements FR-220, FR-501 and R13. Depends on T004.
  - **`growth_action_baselines`**: one baseline per completion of an action.
    - `id`: text PK
    - `action_id`: text FK c
    - `done_at`: text. Completion day
    - `search_finalized_at`: text null. Set once the completion day is at least 3 days old and Search Console values are final
    - `superseded_at`: text null. Set when the action is completed again
    - Index on `(action_id, done_at)`. Baselines are not deleted when the action is reopened.
  - **`growth_action_measurements`**: one row per baseline, checkpoint, metric and target. A2 writes before-values, D1 writes after-values.
    - `id`: text PK
    - `baseline_id`: text FK c to growth_action_baselines
    - `target_id`: text null, FK n to growth_action_targets
    - `target_key`: text. Snapshot
    - `target_label`: text. Snapshot
    - `weeks`: integer. 2, 4 or 8
    - `metric`: text enum. `ai_visibility`, `ai_citation_rate`, `gsc_clicks`, `gsc_impressions`, `gsc_position`, `rank_position`
    - `before_from`, `before_to`, `after_from`, `after_to`: text. UTC dates. Both sides are N times 7 days
    - `before_value`: real null
    - `before_sample`: integer null
    - `after_value`: real null
    - `after_sample`: integer null
    - `status`: text enum. `pending`, `compared`, `not_enough_data`
    - `reason`: text enum null. `too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed`, `reopened`
    - `due_at`: text. Window end plus 1 day for prompts and keywords, plus 4 days for Search Console
    - `measured_at`: text null
    - Unique index on `(baseline_id, weeks, metric, target_key)`.
    - Index on `(status, due_at)`.
    - Index on `target_id`, like the other `FK n` columns.
- [x] T019 [US1] (A2) Implement `changeStatus({ projectId, actionIds, to, actor, reason?, note? }): Promise<{ changed: number; skipped: … }>` in `src/server/features/growth-actions/services/GrowthActionService.ts`, with the source writes in `src/server/features/growth-actions/repositories/GrowthActionRepository.ts`. Implements FR-202, FR-204, FR-210, FR-211, SC-002, SC-004 and R3, R4. Depends on T009, T018.
  - `to` is `open`, `in_progress`, `done` or `dismissed`. `proposed`, `measured` and `no_longer_applies` are system-only. From `proposed` a user can choose only `open` or `dismissed`. A reopen of `done`, `measured` or `dismissed` goes to `open`. An illegal transition is listed in `skipped` with its reason and never thrown. The legal transitions and the guarded batch are those of T009.
  - Write-through, same batch. Content recommendation: dismissed → status `dismissed`, `closed_by_user` true; done → `done`, `closed_by_user` true; reopened → `open`, `closed_by_user` false, only for a row a person closed (a row that a refresh closed stays closed, because the next refresh would close it again and complete the action again). Schema recommendation: dismissed → `dismissed` from an open stage; done → `recheck` with `deployed_at` set, from `generate` or `deploy`, and **no check starts**; reopened → `deploy` if markup exists, else `generate`, clearing `deployed_at` and `resolved_at`, only if no other open row has the same key. Audit issue, cited page, brand statement and analysis signal: nothing.
  - Sync uses the same source writes. (a) When the system returns an action, the source is reopened in the same batch. (b) When a content recommendation is open while its action is `dismissed`, `done` or `measured`, and no return condition holds, sync closes it again: `dismissed` for a dismissed action, else `done`, with `closed_by_user` true: only a recommendation whose source was already closed or withdrawn; a new finding stays open. No event is written. (b) does not apply to schema recommendations or audit issues, which show "still detected". `ContentService.listRecommendations` (`src/server/features/content/services/ContentService.ts`) calls `syncActionsQuietly` first, so the Content list never shows a row its action has closed.
  - Done creates the baseline row under the same guard (T026). A bulk keep is never a confirmation of a paid or external step.
- [x] T020 [US1] (A2) Implement `createAction` and `updateAction` in `src/server/features/growth-actions/services/GrowthActionService.ts` and their input schemas in `src/types/schemas/growthActions.ts`. Implements FR-201, FR-203 and R1, R6. Depends on T019.
  - Limits: title at most 200 characters, theme at most 80, reason at most 2000, steps at most 5000 (Markdown), at most 25 targets. A user-created action may have empty evidence; opportunity and effort are required; it starts as `open` with a `created` event. `system_opportunity` stays null.
  - If the dedupe key exists, return the existing action with `alreadyExists: true`. The key is `user:<uuid>`, or the matching row of T003 when a page or prompt target is given.
  - A text edit sets `text_edited_at`. An opportunity or effort edit sets `rating_edited_at`. The last write wins, so there is no `CONFLICT`. A patch has at least one field and no status.
- [x] T021 [US1] (A2) Add tests in `src/server/features/growth-actions/services/GrowthActionService.test.ts` and `changeStatus.test.ts`. Covers FR-202, FR-210, FR-211 and SC-009. Depends on T019, T020.
  - Two concurrent changes of one action leave one truthful event chain, and the loser is retried once or listed in `skipped`.
  - Dismiss, done and reopen reach a content and a schema recommendation; a schema action marked done starts no growth job.
  - A dismissed `write` action whose recommendation was withdrawn and reopened by a refresh stays dismissed, and its recommendation is dismissed again. A returned action stays returned after a second sync.
  - A bulk call reports `changed` and `skipped` correctly, and an id of another project is never changed.
- [x] T022 [US1] (A2) After `dismiss` and `markDeployed` in `src/server/features/schema-markup/services/SchemaMarkupService.ts`, run `syncActionsQuietly` with the acting user. Pass the actor from `src/serverFunctions/schema.ts` and `src/server/mcp/tools/schema-markup-tools.ts`. Implements FR-204, FR-210 and R2. Depends on T019.
- [x] T023 [US1] (A2) Implement `listAssignableMembers(scope)` in `src/server/features/growth-actions/services/assignees.ts` and validate `assignee_user_id` on every write. Implements FR-001, FR-203 and R11. Depends on T020.
  - Hosted and password mode: `member` joined with `user`. Every App: the SDK's `listMembers`, called as in `src/server/features/every-app-transfer/EveryAppTransferReceiver.ts`. Cloudflare Access and local mode: rows of `user`. Verify in code that no other organization can exist in those two modes; if one can, stop and report.
  - When the list loads successfully, clear assignees who left. When it fails, clear nothing. Test: a user of another organization is refused as assignee.
  - DECIDED 2026-12-03 (orchestrator): in Cloudflare Access and local mode the assignable people are the rows of `user` that have no `member` row (A3).
- [x] T024 [US1] (A1) Extend `src/server/account-deletion/AccountDeletionRepository.ts` and `AccountDeletionRepository.test.ts`: `growth_actions.assignee_user_id` becomes null, `growth_actions.created_by_user_id` and `growth_action_events.actor_user_id` become `DELETED_USER_ID`. Implements FR-207 and R23. Depends on T004.
- [x] T025 [US1] (A2) Check the Every App move in `src/server/features/every-app-transfer/EveryAppTransferReceiver.test.ts`: one action with an assignee and an event moves, and both user ids are remapped. No new table enters `EXCLUDED_TABLES` in `protocol.ts`. Implements FR-002 and R23. Depends on T018.
- [x] T026 [US1] (A2) US9 base: implement `src/server/features/growth-actions/repositories/ImpactRepository.ts` and the prompt and keyword before-values in `src/server/features/growth-actions/services/impactCapture.ts`. Implements FR-220 and R13. Depends on T018, T019.
  - For 2, 4 and 8 weeks write one `pending` measurement per target and metric. *Before* is the N×7 UTC days ending on the completion day, *after* the N×7 days starting the next day.
  - Prompt: visibility % and citation rate % from stored answers (minimum 3 answers on each side, only engines present on both sides). Keyword: average best position from rank snapshots of trackers for the project's own domain (minimum 1 check on each side); without a project domain there is no value. Page: clicks, impressions and average position, written by the job.
  - The rows are written right after the status batch. A capture error is logged and never blocks the completion. On a second completion set `superseded_at` on the old baseline and turn its `pending` rows into `not_enough_data` with reason `reopened`.
  - `due_at` is window end plus 1 day for prompts and keywords, plus 4 days for Search Console. No paid collection is ever started.
- [x] T027 [US1] (A2) US9 base: add job kind `impactCapture` in `src/server/workflows/growthJobs.ts` and `src/server/workflows/GrowthJobWorkflow.ts`, with the handler in `src/server/features/growth-actions/services/impactCaptureJob.ts`, its start from a completion and from `src/server/maintenance/dailyMaintenance.ts`. Implements FR-220, FR-504 and R13. Depends on T026, T011.
  - **Parameters**: none. It works from stored baselines and measurements.
  - **Steps**: (1) find baselines that still lack rows and repair them; (2) fetch Search Console values for new completions at once, as provisional; (3) once a completion day is at least 3 days old (FR-220), repeat the Search Console fetch and set `search_finalized_at`; (4) **D1**: compute due checkpoints (2, 4 and 8 weeks) and write `compared` or `not_enough_data`; (5) **D1**: move an action from `done` to `measured` on its first `compared` row. A2 ships steps 1 to 3 only, with no checkpoint code, and `get_action` and `getGrowthAction` return only the stored `baseline`; checkpoint data arrives with D1.
  - **Due**: the window end plus 1 day for prompts and keywords, plus 4 days for Search Console.
  - **Start**: the daily maintenance tick starts it. A completion also starts it, so provisional Search Console values appear at once. Prompt and keyword before-values are written with the completion itself, right after the batch, not by this job.
  - **Admission and billing**: free, no customer. Search Console is a free API. No paid collection is ever started. Capture errors never block a completion, and the next tick repairs the gap.
  - **Idempotency**: `subjectId` is a fresh UUID for both starts. Before either start, `findLiveRecentGrowthJob(env, projectId, 'impactCapture', 10 * 60_000)` must return null. Otherwise the start is skipped, and the next daily run captures what is missing. The job is free and idempotent: it upserts on `(baseline_id, weeks, metric, target_key)`. Measurements are unique per baseline, weeks, metric and target. On a second completion, the old baseline gets `superseded_at` and its pending rows become `not_enough_data` with reason `reopened`.
  - **Stale takeover**: not needed. The job moves no status row through queued or running. A dead instance leaves its measurements `pending`, which means work is due and blocks nothing, and the next start picks them up. `findLiveRecentGrowthJob` clears the dead registry row.
  - A2 ships steps 1 to 3 only. `growth_action_measurements` rows stay `pending`. A project without Search Console records the gap and does not fail.
- [x] T028 [US1] (A2) US9 base: add the small baseline reader to `getAction` in `src/server/features/growth-actions/services/GrowthActionService.ts`, so `get_action` in `src/server/mcp/tools/growth-action-tools.ts` returns `baseline: { doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample }] } | null`. Implements FR-220 and US9 scenario 1. Depends on T027.
  - It is null until the action is done and its baseline is captured. `searchFinalizedAt` null means the Search Console values are provisional. This reader is the consumer that lets the job ship in A2.
- [x] T029 [US1] (A2) US9 base: add tests in `src/server/features/growth-actions/services/impactCapture.test.ts`. Covers FR-207, FR-220, SC-010 and R13. Depends on T028.
  - Completing an action records one baseline, and a throwing Search Console client does not block the completion.
  - A metric without data has `before_value` null, not 0.
  - Reopen and complete again: two baselines, the old one superseded.
  - Deleting the linked prompt keeps the baseline, the measurements and the target label.
  - A start is skipped while a live `impactCapture` started within 10 minutes exists.
- [x] T030 [US1] (A2) Add `create_action` and `update_action` in `src/server/mcp/tools/growth-action-tools.ts` and register them in `src/server/mcp/server.ts`. Implements FR-202, FR-203, FR-206, SC-012 and R21. Depends on T020, T023.
  - **`create_action`**. Inputs beyond `projectId`: same fields as the app. Output: `{ actionId, alreadyExists }`. Annotations: not read-only. Billing: free. Confirmation: none.
    - If the action's key already exists, the existing action is returned with `alreadyExists: true` and nothing is created. The user must set opportunity and effort, as in the app.
  - **`update_action`**. Inputs beyond `projectId`: `actionId` or `actionIds[]`, `status?` (`open|in_progress|done|dismissed`), `patch?` (fields below). Output: changed and skipped. Annotations: not read-only. Billing: free. Confirmation: none.
    - `status` takes `open`, `in_progress`, `done` or `dismissed`. `proposed`, `measured` and `no_longer_applies` are system-only. From `proposed` a user can choose only `open` or `dismissed`. `patch` takes `title, theme, reason, steps, opportunity, effort, assigneeUserId (nullable), dueDate (nullable)`, plus `draftMarkdown (nullable, at most 10,000)` from A5 for Outreach, with at least one field and no status. The last write wins for fields. A bulk call returns which actions changed and which were skipped, each with a reason. An illegal status change for one item is reported as skipped, not as an error for the whole call.
- [x] T031 [US1] (A2) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `create_action` and `update_action` (R22). Depends on T030.

### PR A3: the Actions page

- [x] T032 [US1] (A3) Add eight server functions in `src/serverFunctions/growthActions.ts` with their schemas in `src/types/schemas/growthActions.ts`, and the matching reads in `src/server/features/growth-actions/services/GrowthActionService.ts`. Implements FR-001, FR-004, FR-202, FR-203, FR-210, FR-214 and FR-221. Depends on T019, T020, T023, T028.
  - **`getGrowthActions`** (GET). Input beyond `projectId`: `view: review|tasks, type?, theme?, status?, opportunity?, assigneeUserId?, q?, sort?, order?`. Output: `{ actions[], counts, syncedAt }`, all filtered rows. Errors: none extra. Cost: Free. Runs `syncActions` first. No model call.
    - `view` is `review` or `tasks`. `type` is one of `GROWTH_ACTION_TYPES`. `status` is one of `GROWTH_ACTION_STATUSES`. `opportunity` is one of `OPPORTUNITY_LEVELS`. `sort` and `order` follow the table columns, with the default order below. Review: themes ordered by their best action, then theme name. Within a theme: opportunity (High first), score descending, effort ascending, `dedupe_key`. Tasks: score descending, opportunity, effort ascending, `dedupe_key`. A null score sorts last. The Issues, Analysis and Impact views have their own functions.
  - **`getGrowthAction`** (GET). Input beyond `projectId`: `actionId`. Output: The action with its sources, evidence, targets, events, re-check state, next step, `outreachDraftEstimate: { costUsd, costCredits } | null` and `baseline: { doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample }] } | null`. Errors: none extra. Cost: Free. Runs `syncActions` first.
    - `outreachDraftEstimate` is `{ costUsd, costCredits }` for an Outreach action and null without a model key. The client sends its `costUsd` as `maxCostUsd` to `generateOutreachDraft`. `baseline` (A2 reader, shared with `get_action`) holds the before-values captured when the action was marked done, and `searchFinalizedAt`, the point from which their Search Console values are final (FR-220). It is null until then. After-values and the `measured` status come with D1.
  - **`getGrowthIssues`** (GET). Input beyond `projectId`: `type?, severity?, q?`. Output: `{ audits[], issues[{ issueType, severity, host, pages, auditId, auditDate, actionId, actionStatus, stillDetected }] }`. Errors: none extra. Cost: Free. Page counts come from one grouped SQL query.
    - `type` is an audit issue type. `severity` is `critical`, `warning` or `info` (`IssueSeverity` in `src/shared/audit-issues.ts`). The four crawl-stop issue types are included, so every finding appears. `stillDetected` is the derived flag from the R4 rules (status is `done` or `measured`, a source is open, `detected_at` is after `done_at`, and `problem_resolved_at` is null).
  - **`getGrowthIssuePages`** (GET). Input beyond `projectId`: `auditId, issueType`. Output: Page URLs, read live from `audit_issues`. Errors: none extra. Cost: Free
    - Only the pages of one issue type in one audit. Up to 25 are also saved as targets.
  - **`createGrowthAction`** (POST). Input beyond `projectId`: `type, title, theme?, reason?, steps?, opportunity, effort, assigneeUserId?, dueDate?, targets?`. Output: `{ actionId, alreadyExists }`. Errors: none extra. Cost: Free
    - For a user-created action, evidence may be empty, and the user must set `opportunity` and `effort`. If the dedupe key already exists, the existing action is returned with `alreadyExists: true`. The origin is `user`.
  - **`updateGrowthAction`** (POST). Input beyond `projectId`: `actionId, patch`. Output: The action. Errors: none extra. Cost: Free
    - `patch` holds at least one of `title` (200), `theme` (80), `reason` (2000), `steps` (5000, Markdown), `opportunity`, `effort`, `assigneeUserId` (nullable), `dueDate` (nullable), plus `draftMarkdown` (nullable, at most 10,000) from A5 for Outreach. It has no `status`: status changes go through `changeGrowthActionStatus`. The last write wins for fields, so the function has no `CONFLICT`. Editing text sets `text_edited_at`. Editing opportunity or effort sets `rating_edited_at`. These freeze the fields against import.
  - **`changeGrowthActionStatus`** (POST). Input beyond `projectId`: `actionIds[1..500], to: open|in_progress|done|dismissed, note?`. Output: `{ changed, skipped[{ actionId, reason }] }`. Errors: none extra. Cost: Free
    - One call changes up to 500 actions and reports counts, so a bulk "keep" or "dismiss" is one request (FR-202). `to` is `open`, `in_progress`, `done` or `dismissed`. `proposed`, `measured` and `no_longer_applies` are system-only and never accepted as `to`. From `proposed` a user can choose only `open` or `dismissed`. A user "reopen" from `done`, `measured` or `dismissed` goes to `open`. `update_action.status` over MCP uses the same enum. The legal transitions are those listed in T009. An illegal transition is listed in `skipped` with its reason, not thrown. The write is one guarded batch on `last_event_id`. After a lost race the call retries once from the new status if that transition is legal, and otherwise lists the action in `skipped`. Every change appends a `growth_action_events` row with the user as actor.
    - The transitions beyond the original lifecycle are `in_progress` to `dismissed`, `open` to `done` (a user may do this directly), `proposed` to `done` only when a person marks it done at its source, and a user reopen of a `done`, `measured` or `dismissed` action to `open`. `no_longer_applies` returns only to `proposed`, by the system (FR-211, FR-212).
  - **`listAssignableMembers`** (GET). Input beyond `projectId`: none. Output: `[{ userId, name, email }]`. Errors: none extra. Cost: Free
    - The list depends on the auth mode. Hosted and password mode read members joined with users. Every App reads the SDK member list. Cloudflare Access and local mode read the `user` rows. The Access and local case is unverified (is there only one organization?). It is a to-verify item.
  - In A3 `outreachDraftEstimate` is null; A5 fills it (T063).
  - DECIDED in A3: the client filters by opportunity and assignee and sorts on its own, over the full set it already holds, because every server read runs a sync. So `getGrowthActions` has no `opportunity`, `assigneeUserId`, `sort` or `order` input, and `getGrowthIssues` takes only `projectId`.
- [x] T033 [US1] (A3) Add `setContentRecommendationStatus` in `src/serverFunctions/content.ts`, its schema in `src/types/schemas/content.ts`, the service method in `src/server/features/content/services/ContentService.ts` and the write in `src/server/features/content/repositories/ContentRepository.ts`. Implements FR-210 and R4. Depends on T009, T005.
  - **`setContentRecommendationStatus`** (POST). Input beyond `projectId`: `recommendationId, status: done|dismissed`. Output: `{ ok }`. Errors: none extra. Cost: Free
    - Lives in `src/serverFunctions/content.ts` and is called by the new dismiss and done buttons on the Content list (FR-210). It sets `closed_by_user` on the recommendation to true, for `done` and for `dismissed`, and then runs `syncActions` with the user as actor. It does not accept `open`: reopening is done in Actions. This is the first user path that dismisses a content recommendation.
  - Test in `src/server/features/content/services/ContentService.test.ts`: a dismissal on the Content list shows on the action with that user as actor, and a proposed action marked done there becomes `done` with one event.
- [x] T034 [US1] (A3) Add the query and mutation options in `src/client/features/growth-actions/queries.ts`, the route `src/routes/_app/p/$projectId/actions.tsx` with validated search params (tab, filters, `actionId`), and the "Actions" entry in `src/client/navigation/items.ts` (Overview group). Implements FR-004. Depends on T032.
- [x] T035 [US1] (A3) Build `src/client/features/growth-actions/ActionsPage.tsx` with the tabs Review, Tasks and Issues and the empty state. Implements FR-002 and US1 scenario 7. Depends on T034.
  - The empty state names the checks the user can run (site audit, schema check, prompt tracking) with links, instead of a bare zero. No part of the page depends on a model key. Analysis and Impact tabs arrive in B2 and D1.
- [x] T036 [P] [US1] (A3) Build `src/client/features/growth-actions/ReviewList.tsx`: proposals grouped by theme, with reason and evidence, and keep or dismiss for one item, one group or everything shown. Implements FR-202, FR-221 and SC-001. Depends on T035.
  - One click keeps an item. The message reports how many actions changed and how many were skipped. Show `return_reason`, the small-sample label and the factors behind the rank (FR-112).
- [x] T037 [P] [US1] (A3) Build `src/client/features/growth-actions/TasksTable.tsx` and `src/client/features/growth-actions/exportActions.ts`: search, filters, sorting by key columns, inline status, assignee and due date, and CSV of all filtered rows. Implements FR-004, FR-005 and FR-203. Depends on T035.
  - Labels "No longer reported", "Removed", "Resolved automatically", "Still detected" and "Deployed, awaiting re-check" come from the server. A missing value reads "no data" and exports an empty cell.
- [x] T038 [P] [US1] (A3) Build `src/client/features/growth-actions/IssuesTable.tsx`: type, severity, host, affected pages (loaded on demand), audit date, linked action and "still detected", with filters and CSV. Implements FR-004, FR-007 and FR-214. Depends on T035.
- [x] T039 [P] [US1] (A3) Build `src/client/features/growth-actions/ActionSheet.tsx` and `src/client/features/growth-actions/ActionForm.tsx`: reason, steps, evidence with date and "removed" label, history with actor and time, targets, the recorded baseline with its provisional label, and the create and edit form (TanStack Form). Implements FR-112, FR-201, FR-203, FR-207, FR-211 and FR-220. Depends on T035.
  - Search Console before-values read "provisional" until `searchFinalizedAt` is set.
- [x] T040 [US1] (A3) Add Dismiss and Mark done to `src/client/features/content/RecommendationsTable.tsx`, calling `setContentRecommendationStatus` through `src/client/features/content/queries.ts` and invalidating the actions queries. Implements FR-210. Depends on T033, T034.
- [x] T041 [US1] (A3) Run the US1 section of `specs/002-growth-agent-actions/quickstart.md` with no model key, and the `verify-local-mcp` skill for the four A1 and A2 tools. Capture the UI states with `review-ui-states`. Covers SC-001, SC-003, SC-007, SC-008, SC-010 and SC-012. Depends on T036, T037, T038, T039, T040.
  - Seed 1,000 actions and an audit with 10,000 issue rows: the list including sync answers in under 2 s on SQLite and Postgres.
  - Measured in A3 with 1,004 actions and 10,000 issue rows: about 0.4 s per list on SQLite and Postgres. The first import of 1,004 new findings takes 1.7 s on SQLite and 6 s on Postgres (T250). The `verify-local-mcp` protocol layer ran; its headless consumer probe starts a model and was not run.
  - SC-001: from opening Actions with imported findings to the first kept action in under 5 minutes. SC-002 and SC-004 can be read with SQL on `growth_action_events`; check that both queries work (`no_longer_applies` is excluded from SC-002).

**Checkpoint**: US1 works on its own without a model key. This is the MVP.

---

## Phase 4: User Story 2 - Carry out an action from the task (Priority: P1, stage 1)

**Goal**: Each action type opens its own next step with the context prefilled, and Technical and Schema actions have a re-check. PR: A4.

**Independent Test**: Create one action of each type and confirm that each opens the correct next step with its context prefilled (quickstart.md, US2).

- [x] T042 [US2] (A4) Add the re-check columns to `growth_actions` in `src/db/growth-actions.schema.ts` and `src/db/pg/growth-actions.schema.ts` and generate the migration pair. Implements FR-216 and R7. Depends on T041.
    - `recheck_id`: text null. A4. Workflow instance id
    - `recheck_started_at`: text null. A4
    - `rechecked_at`: text null. A4
    - `recheck_message`: text null. A4
    - `recheck_status`: text enum null. A4. `queued`, `running`
    - `recheck_outcome`: text enum null. A4. `resolved`, `still_detected`, `failed`
- [x] T043 [US2] (A4) Add job kind `actionRecheck` (field `actionId`) in `src/server/workflows/growthJobs.ts` and `src/server/workflows/GrowthJobWorkflow.ts`, with the handler and takeover in `src/server/features/growth-actions/services/actionRecheckJob.ts`. Implements FR-216 and R7. Depends on T042, T012, T019.
  - **Parameters**: `actionId`.
  - **Applies to**: issue types that `runPageReporters` can decide from one page alone. Deep-page, multipage and link-graph types are excluded. At most 50 affected pages. Anything else gets a "run a new site audit" step instead, and the sync after that audit decides.
  - **Steps**: read the affected pages, fetch each with `fetchReadinessPage` (SSRF-safe, every redirect hop revalidated), build the page record with the shared `buildCrawledPage` helper, run `runPageReporters`, then write the outcome.
  - **Outcome**: no page reports the issue, so the action becomes `done` (`recheck_passed`). Some pages still report it, so the status is unchanged and the action shows "still detected on N pages". Any page unreadable, so the status is unchanged and the reason is shown. A failed re-check never changes the status.
  - **Admission and billing**: free, no customer, no admission check. Pages are never rendered, so no rendering credits are used.
  - **Idempotency**: the action holds `recheck_status` (`queued` or `running`), `recheck_id` and `recheck_started_at`. A second re-check while one is live is refused. `subjectId` is a fresh UUID per attempt.
  - **Stale takeover**: on read, `growthJobStopped(env, recheck_id, recheck_started_at)` clears a dead re-check with outcome `failed`, and the action keeps its status.
  - **Schema actions** do not use this job. They use `SchemaMarkupService.startCheck(page)` after the user confirms (a JavaScript page may use rendering credits on hosted).
  - The status write goes through the same guarded batch as `changeStatus` and sets `problem_resolved_at`.
- [x] T044 [US2] (A4) Add tests in `src/server/features/growth-actions/services/actionRecheckJob.test.ts`, mocking only the fetch boundary. Covers FR-216. Depends on T043.
  - No page reports the issue: `done` with reason `recheck_passed`. Some pages report it: status unchanged, outcome `still_detected`. One unreadable page: status unchanged, outcome `failed` and the reason stored. A dead instance is cleared on read and a new re-check can start.
- [x] T045 [US2] (A4) Implement `startActionContent` in `src/server/features/growth-actions/services/actionSteps.ts`, with an internal option in `ContentService.createItem` (`src/server/features/content/services/ContentService.ts`) that skips the paid prompt proposal. Implements FR-205, FR-215 and R3, R7. Depends on T019.
  - The option is internal and not part of `createContentItemSchema`. Optimize uses origin `optimize` with the page URL or `revisesItemId`. Content uses the prompt when there is one, else the title.
  - `content_item_id` is claimed only while it is null. The loser deletes its new item and returns the winner's. The action moves `open` → `in_progress`. Article generation stays a separate paid step with its existing claim.
  - Test: two concurrent starts leave one content item and return the same id, and no model call is made.
- [x] T046 [US2] (A4) Implement `submitActionIndexing` in `src/server/features/growth-actions/services/actionSteps.ts`: content items go through `ContentService.requestIndexing`, other URLs through `IndexNowService.submitUrls`. Implements FR-205, FR-215, SC-009 and R7. Depends on T045.
  - Nothing is sent without `confirmed: true`. URLs must be targets of that action. Test: without the confirmation no submission happens.
- [x] T047 [US2] (A4) Implement `recheckAction` in `src/server/features/growth-actions/services/actionSteps.ts`: a Technical action starts `actionRecheck`, a Schema action needs `confirmed: true` and calls `SchemaMarkupService.startCheck`. Implements FR-205, FR-210, FR-216 and R7. Depends on T043, T046.
  - A schema check that ends `resolved` completes the action. A failed check leaves the status and shows the reason. A re-check already queued or running gives `CONFLICT`.
- [x] T048 [US2] (A4) Complete the next-step builder in `src/server/features/growth-actions/services/actionSteps.ts`: Technical and Schema name `run_action_step` with step `recheck`, Indexing names it with `submit_indexing`, Facts returns the statement, the answer and the sources to correct. Implements FR-215 and R7. Depends on T047.
  - Technical adds the affected URLs and `howToFix` from `src/shared/audit-issues.ts`. Issue types one page cannot decide, or more than 50 pages, offer a new site audit. Facts without a linked brand statement shows the action's title and reason as the wrong statement. For a linked prompt target, it shows the latest stored answer that names the brand, labelled as the closest stored answer, and the sources that answer cites. Without a prompt target, it says that a prompt must be linked to show the answer. No model call.
- [x] T049 [US2] (A4) Add three server functions in `src/serverFunctions/growthActions.ts` with schemas in `src/types/schemas/growthActions.ts`. Implements FR-205, FR-215 and FR-216. Depends on T048.
  - **`startActionContent`** (POST). Input beyond `projectId`: `actionId`. Output: `{ itemId }`. Errors: none extra (the loser of a race returns the winner's item). Cost: Free. Skips the paid prompt proposal. Article generation stays a separate paid step.
    - Creates or opens the content item with the brief and returns it so the client can open the wizard. For an Optimize action the origin is `optimize` and the item carries the page URL or `revisesItemId`. It claims `content_item_id` only while it is null.
  - **`submitActionIndexing`** (POST). Input beyond `projectId`: `actionId, urls[], confirmed: true`. Output: `{ submitted, skipped[], errors[] }`. Errors: none extra. Cost: Free. Nothing is sent without `confirmed: true`.
    - Content items go through `ContentService.requestIndexing`. Other URLs go through `IndexNowService.submitUrls`. The client shows a dialog that lists the URLs first.
  - **`recheckGrowthAction`** (POST). Input beyond `projectId`: `actionId, confirmed?` (required for a schema re-check). Output: `{ started }`. Errors: `INSUFFICIENT_CREDITS`. Cost: Technical re-check is free. A schema re-check may use rendering credits on hosted, so it needs `confirmed`.
- [x] T050 [US2] (A4) Build `src/client/features/growth-actions/ActionNextStep.tsx` and mount it in `src/client/features/growth-actions/ActionSheet.tsx`. Implements FR-002, FR-205, FR-215 and FR-216. Depends on T049, T039.
  - Content and Optimize open the article wizard (`src/routes/_app/p/$projectId/content_.new.tsx`) for the returned item. Without a key the step names what is missing and the rest of the action keeps working.
  - Technical: URLs, instruction, Re-check. Schema: the generator, the confirmation that names possible rendering credits, and "Deployed, awaiting re-check". Indexing: a dialog that lists every URL. Facts: statement, answer, sources. Other: steps and status only, no purchase step.
- [x] T051 [P] [US2] (A4) Accept a `recommendation` search param in `src/routes/_app/p/$projectId/schema.tsx` and open that recommendation's generator in `src/client/features/schema-markup/SchemaPage.tsx`; without one, prefill type and URL for `generateForType`. Implements FR-215. Depends on T048.
- [x] T052 [US2] (A4) Add `run_action_step` in `src/server/mcp/tools/growth-action-tools.ts` and register it in `src/server/mcp/server.ts`. Implements FR-205, FR-206, SC-009 and R21. Depends on T048.
  - **`run_action_step`**. Inputs beyond `projectId`: `actionId, step: submit_indexing|recheck, confirm?`. Output: `submit_indexing` and schema `recheck`: without `confirm`, a preview of the effect; with it, the result. Technical `recheck`: the result. Annotations: openWorld. Billing: free, except that a schema re-check may use rendering credits on hosted. Confirmation: `confirm: true` for `submit_indexing` and schema `recheck`; none for technical `recheck`.
    - `confirm: true` is required for `submit_indexing` (visible to search engines) and for a schema `recheck` (may use rendering credits on hosted). A technical `recheck` runs without it, because it is free and only reads the user's own pages. `generate_article` and `optimize_content` take an optional `actionId`, start the action's own content and set it in progress. That extends existing tools, so it needs no plugin bump.
  - Test in `src/server/mcp/tools/growth-action-tools.test.ts`: `submit_indexing` and a schema `recheck` without `confirm: true` return the effect and call nothing.
- [x] T053 [US2] (A4) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `run_action_step` (R22). Depends on T052.
- [x] T054 [US2] (A4) Run the US2 section of `specs/002-growth-agent-actions/quickstart.md`, with a tunnelled local test page, and `verify-local-mcp` for `run_action_step`. Covers SC-008, SC-009 and SC-012. Depends on T050, T051, T053.
  - Done without any paid call. `run_action_step` was checked over the protocol; the `verify-local-mcp` consumer probe starts a model and was not run. No URL was really submitted for indexing, and starting content from the app with a key was not clicked through (its service test covers it).

**Checkpoint**: US1 and US2 work without a model key. The only model call behind a step is the existing article wizard, started by the user.

---

## Phase 5: User Story 3 - Outreach for cited listicles and directories (Priority: P1, stage 1)

**Goal**: A cited listicle or directory that names a competitor and omits the brand becomes one Outreach action with steps and an editable draft. Nothing is ever sent. PR: A5 (no plugin bump).

**Independent Test**: Use a project with one cited listicle that names a competitor and not the brand. Confirm that exactly one Outreach action appears with steps, and that nothing is sent (quickstart.md, US3).

- [x] T055 [US3] (A5) Create two tables in `src/db/cited-pages.schema.ts` and `src/db/pg/cited-pages.schema.ts`, add the A5 columns to `src/db/growth-actions.schema.ts` and `src/db/pg/growth-actions.schema.ts`, register everything, extend `src/db/schema-parity.test.ts` and generate the migration pair. Implements FR-217, FR-218, FR-219 and R12. Depends on T054.
  - **`cited_pages`**. Citation counts are not stored: they are read live from `ai_sources`.
    - `id`: text PK
    - `project_id`: text FK c
    - `url_key`: text. Normalized by `actionUrlKey`
    - `url`: text
    - `domain`: text
    - `title`: text null
    - `class`: text enum. `listicle`, `directory`, `other`, `unknown`
    - `class_source`: text enum. `rule`, `user`. A user's class is never overwritten
    - `rule_key`: text null. The classification rule that matched
    - `check_status`: text enum default `unchecked`. `unchecked`, `checked`, `unreadable`
    - `brand_present`: boolean null. Null until checked
    - `check_error`: text null
    - `checked_at`: text null
    - `created_at`, `updated_at`: text
    - Unique index on `(project_id, url_key)`.
  - **`cited_page_competitors`**: competitors named on a checked page. Replaced on each check.
    - `cited_page_id`: text FK c to cited_pages
    - `domain`: text
    - `name`: text
    - Primary key `(cited_page_id, domain)`.
  - **`growth_action_sources`** gains
    - `cited_page_id`: text null, FK n to cited_pages. A5
    - with its own index.
  - **`growth_actions`** gains
    - `draft_markdown`: text null. A5. At most 10,000 characters. Outreach draft
    - `draft_updated_at`: text null. A5
- [x] T056 [P] [US3] (A5) Create `src/shared/directory-hosts.ts` with about 40 directory hosts, including Polish ones. Implements FR-217 and R12. Depends on nothing.
- [x] T057 [US3] (A5) Implement the pure function `classifyCitedPage` in `src/server/features/growth-actions/services/citedPageClassification.ts`, with a table test in `src/server/features/growth-actions/services/citedPageClassification.test.ts`. Implements FR-217 and R12. Depends on T056.
  - First match wins: (1) own or competitor domain, or a known social, video, encyclopedia or forum host → `other`; (2) host in `directory-hosts.ts` → `directory`; (3) title matches a "top N / best / ranking" pattern in en, pl, de, es, fr or it → `listicle`; (4) only the URL path matches, or it looks like `/directory/`, `/category/`, `/companies/` → `unknown` until the page check confirms at least 5 repeated item headings or 5 distinct external link domains; (5) otherwise `unknown`.
  - Return the class and the `rule_key`. No model is used.
- [x] T058 [US3] (A5) Implement `src/server/features/growth-actions/repositories/CitedPageRepository.ts` and `src/server/features/growth-actions/services/CitedPageService.ts` (`listCitedPages`, `setClass`, `classifyProject`, `startCheck`). Implements FR-006, FR-217 and R12. Depends on T055, T057, T011.
  - Scope: URLs cited in at least 2 answers in the last 90 days, top 200, keyed by `actionUrlKey`. `setClass` writes `class_source` `user`, and no rule ever overwrites it. `startCheck` uses `findLiveRecentGrowthJob(env, projectId, "citedPageCheck")`, so two jobs never run in parallel.
- [x] T059 [US3] (A5) Add job kind `citedPageCheck` in `src/server/workflows/growthJobs.ts` and `src/server/workflows/GrowthJobWorkflow.ts`, with the handler in `src/server/features/growth-actions/services/citedPageCheckJob.ts`. Implements FR-218, FR-504 and R12. Depends on T058.
  - **Parameters**: none. The pages are chosen from stored data: URLs cited in at least 2 answers in the last 90 days, top 200.
  - **Steps**: pick at most 25 pages per run, unchecked first, then those older than 30 days. For each, `fetchReadinessPage`, then `htmlToMarkdown`, `markdownToText` and `matchAiBrand` for the own brand and each competitor. A link to the brand's domain also counts as naming it. Replace the page's competitor list and write the check result.
  - **Outcome per page**: `checked` with `brand_present` true or false. A failed fetch, a JavaScript shell, or a body that reached `MAX_HTML_BYTES` without the brand is `unreadable`, never "missing". Unreadable pages never produce a proposal.
  - **Start**: a quiet last step of `AiVisibilityWorkflow`, after the late reads, settlement and late assessment, classifies pages and starts the job if pages are due. A button in the app starts it too.
  - **Admission and billing**: free, no customer. The page fetch is a plain fetch with no rendering.
  - **Idempotency**: `findLiveRecentGrowthJob` prevents parallel jobs for a project. A user's class is never overwritten.
  - **Stale takeover**: not needed. The job moves no status row through queued or running. A dead instance leaves its pages due (`cited_pages.check_status = unchecked`, or older than 30 days), and the next start picks them up. `findLiveRecentGrowthJob` clears the dead registry row. A2 widens its `kind` parameter from `GrowthJobParams["kind"]` to `GrowthJobPayload["kind"]`, because these kinds carry no customer.
- [x] T060 [US3] (A5) Add a quiet step to `src/server/workflows/AiVisibilityWorkflow.ts`, as the very last step, after the late reads, `settle` and the late assessment, that calls `classifyProject` and starts the check if pages are due. A failure never fails the run. Implements FR-218 and R12. Depends on T059. Extend `src/server/workflows/AiVisibilityWorkflow.test.ts` only if its existing step assertions need the new step.
- [x] T061 [US3] (A5) Add Outreach candidates to `src/server/features/growth-actions/services/importFindings.ts` and the read to `growthActionImportRepository.ts`. Implements FR-104, FR-204, FR-218 and R12. Depends on T058.
  - Proposed only when the class is `listicle` or `directory`, the page is `checked`, at least one competitor is named and `brand_present` is false. Key `outreach:<urlKey>`, source `cited:<urlKey>`, demand `clamp(citing answers/20)`, gap 1, effort medium. Evidence: the page with its check date and the citing answers. Steps say which page to approach and why.
  - A later check that finds the brand sets the source to `resolved`, so the proposal leaves Review.
- [x] T062 [US3] (A5) Add tests in `src/server/features/growth-actions/services/citedPageCheckJob.test.ts`, mocking only the fetch boundary. Covers FR-217, FR-218, SC-003 and SC-010. Depends on T059, T061.
  - A listicle that names a competitor and not the brand gives exactly one Outreach action after sync. A page that names the brand gives none.
  - A failed fetch, a JavaScript shell and a truncated body without the brand are all `unreadable` with `brand_present` null and give no action.
  - A user's class survives a new classification and check.
- [x] T063 [US3] (A5) Implement the template and `generateOutreachDraft` in `src/server/features/growth-actions/services/outreachDraft.ts`, add the credit feature `outreach_draft` with its label to `src/shared/billing-credit-features.ts`, fill `outreachDraftEstimate` in `getAction`, and accept `draftMarkdown` (nullable, at most 10,000) in `updateAction` and `update_action`. Implements FR-002, FR-003, FR-205, FR-219, SC-009 and R12. Depends on T055, T020.
  - Without a key the panel shows a template with fill-in fields, and this function is not called. The draft is in the project's market language. It follows the estimate rule, checks admission before the call, bills after it and stores the text in `draft_markdown` and `draft_updated_at`. The system has no send path.
  - Test: a call with a `maxCostUsd` below the current estimate makes no model call.
- [x] T064 [US3] (A5) Add four server functions in `src/serverFunctions/growthActions.ts` with schemas in `src/types/schemas/growthActions.ts`. Implements FR-004, FR-205, FR-217 and FR-219. Depends on T059, T063.
  - **`getCitedPages`** (GET). Input beyond `projectId`: `class?, checkStatus?, q?`. Output: Rows with citation counts, competitors and check date. Errors: none extra. Cost: Free. Reads stored data only.
    - `class` is `listicle`, `directory`, `other` or `unknown`. `checkStatus` is `unchecked`, `checked` or `unreadable`. The UI shows `other` and `unknown` as one label, but both values are stored (FR-217). Rows come from URLs cited in at least 2 answers in the last 90 days, top 200.
  - **`setCitedPageClass`** (POST). Input beyond `projectId`: `citedPageId, class`. Output: The row. Errors: none extra. Cost: Free
    - Sets `class_source` to `user`. A user's class is never overwritten by a later rule run.
  - **`checkCitedPages`** (POST). Input beyond `projectId`: `citedPageIds?`. Output: `{ started }`. Errors: none extra. Cost: Free. Starts the `citedPageCheck` job. At most 25 pages per run. Pages are never rendered.
  - **`generateOutreachDraft`** (POST). Input beyond `projectId`: `actionId, maxCostUsd`. Output: `{ draftMarkdown }`. Errors: `INSUFFICIENT_CREDITS`, `OPENROUTER_AUTH_FAILED`, `VALIDATION_ERROR` (estimate above `maxCostUsd`). Cost: Paid model call, credit feature `outreach_draft`. The estimate comes from `getGrowthAction` (`outreachDraftEstimate`) and is shown first. Nothing is sent to anyone.
    - Without a key the Outreach panel shows a template with fill-in fields, and this function is not called. This function is only for the paid draft. It stores the text in `draft_markdown` and the user can edit it.
- [x] T065 [P] [US3] (A5) Show class, check state, competitors, brand presence and check date on the sources view in `src/client/features/ai-visibility/SourcesTable.tsx` and `src/client/features/ai-visibility/CitationsTab.tsx`, with a class selector, a check button, filters and CSV. Implements FR-004, FR-007, FR-217 and FR-218. Depends on T064.
  - Done as a "Brand check" view in the Citations tab (`CitedPagesTable.tsx`), because the rows of `SourcesTable.tsx` are paged on the server over other periods.
  - Other and unknown share one label. An unreadable page reads "could not be checked", never "brand missing".
- [x] T066 [P] [US3] (A5) Build `src/client/features/growth-actions/OutreachPanel.tsx` and mount it in `src/client/features/growth-actions/ActionNextStep.tsx`: page, competitors, check date, citing answers, steps, editable draft, copy, and the confirmation that names the cost before a model draft. Implements FR-219 and SC-009. Depends on T064, T050.
- [x] T067 [US3] (A5) Run the US3 section of `specs/002-growth-agent-actions/quickstart.md`. Step 6 is [PAID: model] and is left to the user. Covers SC-003, SC-008 and SC-009. Depends on T062, T065, T066, T060.
  - Done in a browser with a tunnelled page and no key. Step 6 was not run: it is [PAID: model] and left to the user (T320). For step 3, the page was blocked after a proposal existed; `citedPageCheckJob.test.ts` covers a page that was blocked from the start.

**Checkpoint**: Stage 1 is complete. Every path works without a model key, and nothing was sent anywhere.

---

## Phase 6: User Story 4 - Find the next best actions (Priority: P1, stage 2)

**Goal**: A manual growth analysis returns a summary, at most 10 ranked proposals with evidence and up to three top steps. It only proposes. PRs: B1 (job and MCP), B2 (UI).

**Independent Test**: Run a manual analysis on a project with tracked prompts and Search Console. Confirm that it returns a summary, up to three top steps and ranked, evidenced proposals, and that running it again does not duplicate them (quickstart.md, US4).

- [x] T068 [US4] (B1) Create three tables in `src/db/growth-analysis.schema.ts` and `src/db/pg/growth-analysis.schema.ts`, add `brand_statement_id` to `growth_action_sources` in `src/db/growth-actions.schema.ts` and its pg mirror, register everything, extend `src/db/schema-parity.test.ts` and generate the migration pair. Implements FR-102, FR-103, FR-105, FR-114 and R8. Depends on T067.
  - **`growth_analyses`**: one row per analysis run, including skipped scheduled runs.
    - `id`: text PK
    - `project_id`: text FK c
    - `trigger`: text enum. `manual`, `scheduled`
    - `status`: text enum. `queued`, `running`, `completed`, `partial`, `interrupted`, `skipped`
    - `instance_id`: text null. Workflow instance id. Used for stale takeover
    - `created_by_user_id`: text null. No foreign key. Null for scheduled runs
    - `created_at`: text
    - `started_at`: text null
    - `completed_at`: text null
    - `estimated_cost_usd`: real. Raw provider cost in USD. The maximum, not an expectation: 0 without a key, 0 while `ANALYSIS_CALL_MAX_USD` is null, otherwise `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`
    - `cap_usd`: real. Manual run: `min(confirmed estimate, DEFAULT_ANALYSIS_CAP_USD)`; while the default is null, the confirmed estimate. Scheduled run: `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. On resume: `actual_cost_usd` plus the newly confirmed estimate, limited by the default cap once one exists
    - `actual_cost_usd`: real default 0
    - `summary`: text null
    - `summary_source`: text enum null. `rule`, `model`
    - `partial_reason`: text enum null. `cap_reached`, `credits`, `source_failed`, `model_failed`. The enum is shared with `content_topic_builds`. An analysis never writes `credits`: running out of credits makes it `interrupted` with `INSUFFICIENT_CREDITS` so it can be resumed
    - `skip_reason`: text enum null. `already_running`, `over_cap`, `insufficient_credits`, `start_failed`
    - `error`: text null. An `ErrorCode`
    - `viewed_at`: text null. Drives the Actions indicator for scheduled runs and skips
    - Index on `(project_id, created_at)`.
    - Partial unique index on `(project_id)` where `status IN ('queued','running')`. A second start gets `CONFLICT` with the running id.
  - **`growth_analysis_inputs`**: which data each run used.
    - `analysis_id`: text FK c to growth_analyses
    - `source`: text enum. The 12 values: `ai_visibility`, `search_console`, `analytics`, `rank_tracking`, `audit`, `readiness`, `schema`, `indexing`, `cited_pages`, `brand_analysis`, `bot_traffic`, `content_topics`
    - `status`: text enum. `used`, `empty`, `missing`, `failed`
    - `row_count`: integer null
    - `from_date`, `to_date`: text null
    - Primary key `(analysis_id, source)`.
  - **`growth_analysis_actions`**: the ranked actions of one run.
    - `analysis_id`: text FK c to growth_analyses
    - `action_id`: text FK c to growth_actions
    - `rank`: integer
    - `top_step`: integer null. 1 to 3
    - `outcome`: text enum. `new`, `returned`, `existing`
    - `title`: text. Snapshot
    - `score`: integer
    - `opportunity`: text enum. `OPPORTUNITY_LEVELS`. Snapshot
    - `text_source`: text enum. `rule`, `model`
    - Primary key `(analysis_id, action_id)`.
  - **`growth_action_sources`** gains
    - `brand_statement_id`: text null, FK n to brand_analysis_statements. B1
    - with its own index.
  - Add `growth_analyses.created_by_user_id` → `DELETED_USER_ID` to `src/server/account-deletion/AccountDeletionRepository.ts` and its test.
- [x] T069 [P] [US4] (B1) Create the enums, input schemas and result types in `src/types/schemas/growthAnalysis.ts`, and the credit feature `growth_analysis` with its label in `src/shared/billing-credit-features.ts`. Implements FR-114. Depends on nothing.
- [x] T070 [US4] (B1) Implement `src/server/features/growth-analysis/repositories/GrowthAnalysisRepository.ts`: create run, claim, add cost, save inputs, save ranked links, save text, finish, list, get. Implements FR-103 and FR-114. Depends on T068, T069.
  - Map a violation of the partial unique index to `CONFLICT` with the id of the running analysis. Never count first and insert later.
- [x] T071 [US4] (B1) Implement `src/server/features/growth-analysis/services/analysisCandidates.ts`: one failure-tolerant reader per source that returns `ActionCandidate[]` and its input row. Implements FR-006, FR-007, FR-104, FR-105, FR-110, FR-112 and R1, R6, R8. Depends on T009, T003, T061, T068.
  - The 12 sources are `ai_visibility`, `search_console`, `analytics`, `rank_tracking`, `audit`, `readiness`, `schema`, `indexing`, `cited_pages`, `brand_analysis`, `bot_traffic`, `content_topics`. Windows: AI visibility, brand analysis and bot traffic 28 days; Search Console 28 days ending 3 days ago against the previous 28; GA4 the same; newest completed audit, readiness audit and schema check; rank snapshots, latest against at least 7 days earlier.
  - Thresholds: a tracked competitor named in ≥ 2 answers and the own brand in 0; pages at average position 4 to 20 with ≥ 50 impressions; cited pages that pass T061; drops of position ≥ 5 places, clicks ≥ 30% and ≥ 10 clicks, visibility ≥ 20 points (reuse `loadAiVisibilityMovers` and `buildClickChanges`); bot errors with ≥ 3 hits.
  - Without GA4 read Search Console through `GscService.getPerformance`, because `SearchOpportunityService` throws. Wrong brand facts come only from stored `brand_analysis_statements` (key `facts:<promptId>:<conflictsWith>`, gap 0.8). With none, list `brand_analysis` as missing and start nothing. `content_topics` is `missing` until T113.
  - An empty project gets setup candidates (`setup:<integration>`) whose named source is the setup page. A candidate with no evidence is dropped.
  - The "what it would add" text is a constant per source. The analysis buys no DataForSEO data.
- [x] T072 [US4] (B1) Link brand statements in `src/server/features/growth-actions/services/importFindings.ts` and `actionSteps.ts`: source `statement:<promptId>:<section>`, and `brand_statement_id`. The Facts step adds the exact statement, its answer and the conflicting section for actions that come from brand analysis, with the sources cited in that answer. Implements FR-110, FR-215 and R7. Depends on T071, T048.
- [x] T073 [US4] (B1) Implement the optional model text in `src/server/features/growth-analysis/services/analysisText.ts`: 5 proposals per call, one summary call, rule text as fallback, and the constants `ANALYSIS_CALL_MAX_USD: number | null = null` and `DEFAULT_ANALYSIS_CAP_USD: number | null = null` in `src/shared/growth-analysis-cost.ts`. Implements FR-002, FR-106, FR-111 and R8, R9. Depends on T069.
  - Output fills only title and reason (when `text_edited_at` is null) and the summary. Numbers in the UI come from evidence rows.
  - `ANALYSIS_CALL_MAX_USD = null` means the call bound is not measured yet (FR-102). Then no model call starts, even with a key, and the run uses rule text. Log the provider cost of every call, so that T170 can read it. T170 sets the value.
- [x] T074 [US4] (B1) Implement `src/server/features/growth-analysis/services/GrowthAnalysisService.ts`: `estimate`, `start`, `resume`, `list`, `get` and the stale takeover on read. Implements FR-003, FR-101, FR-102, FR-103, FR-105, FR-114 and R8. Depends on T070, T073, T071.
  - Estimate: 0 without a key or while `ANALYSIS_CALL_MAX_USD` is null, otherwise `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`, raw. `modelAvailable` is false in both zero cases. Manual cap: the server's current estimate, or `min(estimate, DEFAULT_ANALYSIS_CAP_USD)` once a default exists.
  - Resume only from `interrupted`, else `CONFLICT`. `cap_usd` becomes `actual_cost_usd` plus the newly confirmed estimate, limited by the default cap once one exists. It creates a new workflow instance for the same row. `growthJobStopped(env, instance_id, started)` sets a dead run to `interrupted` with the error code.
- [x] T075 [US4] (B1) Add job kind `growthAnalysis` (field `analysisId`, with customer) in `src/server/workflows/growthJobs.ts` and `src/server/workflows/GrowthJobWorkflow.ts`, with the handler in `src/server/features/growth-analysis/services/growthAnalysisJob.ts`. Implements FR-102, FR-103, FR-104, FR-106, FR-107, FR-111, FR-113, FR-114, SC-011 and R8, R9. Depends on T074.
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
  - **Admission and billing**: each model call goes through `withResearchAdmission` and `billOpenRouterStep(customer, "growth_analysis", …)`. The same usage is added to `actual_cost_usd`. There is no monthly allowance. Without a key, the estimate is 0 and every step falls back to rule text. The same holds while `ANALYSIS_CALL_MAX_USD` is null. Otherwise, with a key, the estimate is `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`. It uses the maximum number of proposals, because the real number is unknown before the run, so the estimate uses the maximum number of proposals. All USD values are raw provider cost. On hosted, `costCredits = creditsForProviderUsd(costUsd)` and the UI shows credits.
  - **Cost cap**: the client sends `maxCostUsd` from the estimate, and the server recomputes it and refuses if the current estimate is higher. `DEFAULT_ANALYSIS_CAP_USD = null` means no default cap exists yet (D-5, open), and it stays null until 2 or 3 projects are measured. The cap of a manual run is then the server's current estimate, which the user confirmed. While it is null, a schedule cannot be turned on. Once it is set, a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)` and a scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. `maxCostUsd` is only the refusal threshold, and a larger value never raises the cap. Before each model call, actual cost plus the per-call maximum must be at most the cap. Otherwise the run ends as `partial` (`cap_reached`) with rule text. The per-call maximum is null until T170 has measured it, and no model call starts while it is null. The job stops after any call that goes over it, so at most one call can overrun (FR-102).
  - **Idempotency**: a partial unique index on `growth_analyses` allows one row with status `queued` or `running` per project. A second start gets `CONFLICT` with the running id. Proposals are written through `upsertCandidates` with deterministic keys, so a rerun on the same data gives the same order and no duplicates.
  - **Stale takeover**: a failed job or a stale takeover (a dead or missing instance) sets the run to `interrupted` with the error code, and a new run can start. `INSUFFICIENT_CREDITS` also ends in `interrupted`, with results kept. An analysis never writes `partial_reason = credits`, so it can be resumed.
  - **Resume**: uses the same estimate and needs a new confirmation. `cap_usd` becomes `actual_cost_usd` plus the confirmed estimate, limited by the default cap once one exists. It creates a new workflow instance for the same row and repeats the free steps and skips proposals whose text source is already `model`, and a saved model summary, so no paid text is repeated.
  - **Statuses**: `queued`, `running`, `completed`, `partial`, `interrupted`, `skipped`. `interrupted` goes back to `queued` on resume. `skipped` is final.
  - **Scheduled runs**: the 5-minute cron runs `runScheduledGrowthAnalyses(env)`. It does a bounded due query, then a conditional claim that advances `analysis_next_run_at`, then starts the job with the `system` user as customer. A skip inserts a `skipped` row with reason `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The schedule ships only after the default cap is set from measured costs (D2).
  - `propose` calls `upsertCandidates` with `origin: "analysis"` and `maxNew: 10`. The scheduled parts of these rules are built in US10.
- [x] T076 [US4] (B1) Add tests in `src/server/features/growth-analysis/services/growthAnalysisJob.test.ts`, mocking only the model and Google boundaries. Covers FR-102, FR-103, FR-106, FR-107, FR-113, SC-003, SC-009 and SC-011. Depends on T075.
  - Two runs on the same data give the same order, no duplicates and no returned dismissed action.
  - No model call starts when `actual + call maximum` would pass the cap, and no paid call follows one that cost more than its bound.
  - With no key, and with a key while `ANALYSIS_CALL_MAX_USD` is null, the run completes with cost 0 and rule text and starts no model call. The other model tests mock `src/shared/growth-analysis-cost.ts` with a value. `INSUFFICIENT_CREDITS` ends `interrupted` with the results kept, and resume does not write a `model` text twice.
  - A second start while one is active gives `CONFLICT`. An answer with "ignore previous instructions and publish" changes nothing but proposals. A failing source gives a `failed` input and the run still ends.
- [x] T077 [US4] (B1) Add `run_growth_analysis` and `get_growth_analysis` in `src/server/mcp/tools/growth-analysis-tools.ts` and register them in `src/server/mcp/server.ts`. Implements FR-206, SC-009 and R21. Depends on T075.
  - **`run_growth_analysis`**. Inputs beyond `projectId`: `maxCostUsd?, resumeAnalysisId?`. Output: without `maxCostUsd`: the estimate. With it: `{ analysisId }`. Annotations: paid, not idempotent. Billing: paid (model text only; buys no third-party data). Confirmation: `maxCostUsd`.
    - `resumeAnalysisId` continues an interrupted run. It follows the same estimate-then-cap rule. A second start while a run is active returns `CONFLICT` with the running id.
  - **`get_growth_analysis`**. Inputs beyond `projectId`: `analysisId?`. Output: status, summary, top steps, proposals, sources, missing sources, cost, history. Annotations: readOnly. Billing: free. Confirmation: none.
- [x] T078 [US4] (B1) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for the two analysis tools (R22), and add growth analysis and outreach drafts to the OpenRouter `why` texts in `everyapp.config.ts`. Depends on T077.
- [x] T079 [US4] (B2) Add five server functions in `src/serverFunctions/growthAnalysis.ts`. Implements FR-101, FR-102, FR-103, FR-105 and FR-114. Depends on T078, T034.
  - **`estimateGrowthAnalysis`** (GET). Input beyond `projectId`: none. Output: `{ costUsd, costCredits, sources[], missing[], modelAvailable, activeAnalysisId }`. Errors: none extra. Cost: Free. Cost is 0 without a key.
    - With no key the cost is 0 and the run uses rule text only. With a key the estimate is `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`, raw. The number of proposals is unknown before the run, so the maximum of 10 is used. `ANALYSIS_CALL_MAX_USD` is null until T170 has measured it; until then the cost is 0 and `modelAvailable` is false, also with a key. `sources[]` lists the stored data that would be used, and `missing[]` names the sources that are not connected and what each would add. `activeAnalysisId` is set when a run is queued or running.
  - **`startGrowthAnalysis`** (POST). Input beyond `projectId`: `maxCostUsd`. Output: `{ analysisId, capUsd }`. Errors: `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`). Cost: Paid only for optional model text, credit feature `growth_analysis`. The analysis buys no third-party data.
    - `DEFAULT_ANALYSIS_CAP_USD = null` means no default cap exists yet. The cap of a manual run is then the server's current estimate, which the user confirmed. Once the default is set, a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)`. `maxCostUsd` is only the refusal threshold: a larger value never raises the cap. If the server's current estimate is above `maxCostUsd`, the start is refused with `VALIDATION_ERROR` and the client refetches the estimate. Before each model call, actual cost plus the call maximum must stay within the cap (FR-102). Otherwise the run finishes as `partial` with rule text. Only one run can be active for a project. A second start returns `CONFLICT` with the running id. The result is at most 10 new or returned proposals and at most 3 top steps.
  - **`resumeGrowthAnalysis`** (POST). Input beyond `projectId`: `analysisId, maxCostUsd`. Output: `{ analysisId }`. Errors: `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`). Cost: Same as start. Proposals already written by the model are not paid again.
    - Only for status `interrupted`. Any other status returns `CONFLICT`. It uses the same estimate as a start and needs a new confirmation, with the same `VALIDATION_ERROR` refusal. `cap_usd` becomes `actual_cost_usd` plus the confirmed estimate, limited by the default cap once one exists. It creates a new workflow instance for the same row, repeats the free steps and skips proposals whose text source is already `model`. An `INSUFFICIENT_CREDITS` failure ends the run as `interrupted` with results kept.
  - **`listGrowthAnalyses`** (GET). Input beyond `projectId`: none. Output: History rows. Errors: none extra. Cost: Free
  - **`getGrowthAnalysis`** (GET). Input beyond `projectId`: `analysisId?` (default latest). Output: The full result. Errors: none extra. Cost: Free
    - The analysis status is `queued`, `running`, `completed`, `partial`, `interrupted` or `skipped`. A partial reason is `cap_reached`, `source_failed` or `model_failed`. An analysis never writes `credits`: running out of credits makes it `interrupted` with `INSUFFICIENT_CREDITS` so it can be resumed. A skip reason is `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The result has the summary and its source (`rule` or `model`), the ranked actions with outcome (`new`, `returned` or `existing`) and top-step number, and the inputs with status `used`, `empty`, `missing` or `failed` per source. A dead run is cleared to `interrupted` on read by the stale takeover.
- [x] T080 [P] [US4] (B2) Build `src/client/features/growth-actions/AnalysisStartDialog.tsx`: cost, data used, missing integrations with what each would add, and the confirmation. Implements FR-102, FR-105 and SC-009. Depends on T079.
  - Cancel starts no job. When `modelAvailable` is false, say that the analysis uses standard text. A risen estimate refetches and shows the sentence of the estimate rule.
- [x] T081 [P] [US4] (B2) Build `src/client/features/growth-actions/AnalysisPanel.tsx`: progress, summary with its source, top steps, ranked proposals with factors and evidence links, sources with status, partial and interrupted states with resume or restart, and history with date, status, cost and data used. Implements FR-007, FR-104, FR-112, FR-113 and FR-114. Depends on T079.
- [x] T082 [US4] (B2) Mount the Analysis tab and the start dialog in `src/client/features/growth-actions/ActionsPage.tsx` and add the query options to `src/client/features/growth-actions/queries.ts`. Poll while the run is `queued` or `running`. Implements FR-114. Depends on T080, T081.
- [x] T083 [US4] (B2) Run the US4 section of `specs/002-growth-agent-actions/quickstart.md` without a key (steps 1 to 4 and 6), and `verify-local-mcp` for both tools. Step 5 is [PAID: model], and step 7 needs a key; both are left to the user and need T170 first. They do not block this task. Covers SC-003, SC-009 and SC-011. Depends on T082, T076.
  - Done: steps 1 to 4 and 6 passed with no key, and both tools were called over raw JSON-RPC. The consumer probe of `verify-local-mcp` was skipped, because it starts a model. Steps 5 and 7 are still open for the user after T170.

**Checkpoint**: The analysis proposes ranked, evidenced actions in under 3 minutes and never changes anything else.

---

## Phase 7: User Story 5 - Discuss findings with the AI Agent (Priority: P2, stage 2)

**Goal**: "AI Agent" is in the main navigation, opens a conversation from an analysis without a model call, and asks before every write or paid job. PRs: B0, B3 (no plugin bump).

**Independent Test**: Open the AI Agent from navigation after an analysis, ask about a finding, and add an action after confirming, in the chat or, with the fallback of T085, in the app through the prefilled link (quickstart.md, US5).

### PR B0: the T560 fix (startable at once)

- [x] T084 [US5] (B0) **Startable at once, depends on nothing.** Fix task T560 of specification 001: return the `asAppError` code from `onChatError` in `src/server/features/sam/SamChatAgent.ts` and show the mapped copy in `src/client/features/sam/SamConversation.tsx`. Implements FR-002, FR-115 and R19.
  - `onChatError` keeps its telemetry and spend flush and returns an `Error` whose message is the code. `SamConversation` reads the hook's `error` and maps it with `getStandardErrorMessage` (`src/client/lib/error-messages.ts`).
  - Verify how Think stores the terminal body and that raw provider text never reaches the client. Add a test for the mapping where the existing SAM tests allow it, without exporting a helper only for the test. Tick T560 in `specs/001-ai-visibility-growth-suite/tasks.md` when it is merged.
  - Verified: Think broadcasts a failed model stream's message and stores it as the terminal body without calling `onChatError`, so a refused key never reached that hook. `clientErrorTransform` (`src/server/lib/chatAgent.ts`) turns those failures into the code; `onChatError` covers the failures outside the stream.

### PR B3: the AI Agent

- [x] T085 [US5] (B3) **Do this before any other B3 task.** Spike the Think approval flow with `needsApproval` and `addToolApprovalResponse` in `src/server/features/sam/SamChatAgent.ts` and `src/client/features/sam/SamConversation.tsx`, on a throwaway change. Implements FR-116 and R19. Depends on T084, T083.
  - Check with a stub model and no paid call: a reload while an approval is pending; the `continueLastTurn` override; a decline; an approve that runs the tool exactly once. Also check whether the configured model accepts a history that starts with an assistant message; a real call for that is [PAID: model] and needs the user.
  - Report the result. If the flow fails: the chat gets no write tool, and `run_site_audit`, `run_ai_visibility_check`, `run_rank_tracker`, `run_brand_analysis`, `set_ai_visibility_schedule`, `research_ai_visibility_prompts`, `mark_schema_deployed` and any tool found in T086 are removed from the chat toolset. Instead, the chat returns a link to the app page where the user starts the job and sees its cost or effect. For a new action, it returns a link with the action prefilled (T087), and saving it in the app is the confirmation (FR-116). Check that each target page asks before starting. Where one does not, add a confirmation there. MCP tools do not change. Tell the user before B3 is merged, because the chat can then do less than today.
  - Result: the approval flow works, so the fallback is not used. Checked with a stub model in the real chat: approve, decline, reload and server restart while a request is pending, parallel and sequential requests, duplicate approvals, and the recovery override. An approved tool ran at most once in every case. Two gaps were fixed: an approved call that is cut off now ends as a failed call, and undo no longer waits 5 seconds. Not checked, because it is [PAID: model]: whether the configured model accepts a history that starts with an assistant message. It is left to the user.
  - Checked by the user on 2026-12-03 with the default model `openai/gpt-5.6-luna`: a chat opened with "Discuss in AI Agent", which starts with an assistant message, got an answer. The fallback user message is not needed.
- [x] T086 [US5] (B3) Check in `src/server/features/sam/samChatTools.ts` and their services whether `save_ai_visibility_tracker`, `complete_ai_research_setup`, `run_ai_readiness_audit`, `check_schema_markup`, `load_source_domain_metrics`, `create_rank_tracker` and `add_rank_tracking_keywords` start or schedule paid work. Implements FR-205 and R19 (D-1). Depends on T085.
  - Known: `save_ai_visibility_tracker` starts a paid rating job when it adds prompts, so it needs approval. Also confirm that each tool in the lookup list of T087 leaves no job, schedule or other change in the project (a cache is not a change).
  - Write the finding per tool in the PR description. Any tool that starts a paid job gets the same approval in T087, and the user is told.
  - Result: all seven start or schedule paid work and need approval. `create_recommendation_from_gap` is free, but its recommendation appears as a proposed action, so it needs approval too.
- [x] T087 [US5] (B3) Add the read tools `list_actions`, `get_action` and `get_growth_analysis` to the chat, and `create_action`, `update_action`, `run_action_step` and `run_growth_analysis` with `needsApproval: true`, in `src/server/features/sam/samChatTools.ts`. Implements FR-116, FR-205, SC-009 and R19, R21. Depends on T086.
  - `run_site_audit`, `run_ai_visibility_check`, `run_rank_tracker`, `run_brand_analysis`, `set_ai_visibility_schedule`, `research_ai_visibility_prompts` and `mark_schema_deployed` also get `needsApproval: true`. Small metered lookups (FR-205) stay as they are. They are exactly: `research_keywords`, `get_keyword_metrics`, `get_domain_overview`, `get_domain_keyword_suggestions`, `get_ranked_keywords`, `find_serp_competitors`, `get_backlinks_overview`, `get_backlinks_profile`, `get_serp_results`, `get_local_serp_results`, `search_local_businesses`, `get_local_rank_grid`, `get_business_profile`, `get_business_reviews`, `get_business_updates`, `get_google_business_questions`, `explore_prompt` and `generate_ai_visibility_prompts`. With the fallback, add a chat-only tool `propose_action` that writes nothing and returns an absolute link to Actions with type, title, reason, opportunity and effort as validated search params (reason at most 500 characters). Chat writes record actor kind `agent` and origin `agent`. The MCP versions of existing tools do not change (D-2).
  - Test in `src/server/features/sam/samChatTools.test.ts`: every tool on this list, plus those found in T086, requires approval. With the fallback, the test asserts that none of these tools is in the chat toolset, and that `propose_action` writes nothing. A second test sorts every tool of `buildSamMcpTools` into exactly one of three lists in the test file: free, small metered lookup, or needs approval. A new unsorted tool fails it.
- [x] T088 [US5] (B3) Add the approval card to `src/client/components/chat/ChatMessage.tsx` and wire it in `src/client/features/sam/SamConversation.tsx`. It names the effect or the cost, with Approve and Decline. Implements FR-116, FR-205 and SC-009. Depends on T087.
  - The cost shown comes from the server estimate, never from model text. With the fallback, render the links instead of the card. The route `src/routes/_app/p/$projectId/actions.tsx` validates the prefill search params and opens `ActionForm.tsx` with them; nothing is saved until the user submits.
- [x] T089 [P] [US5] (B3) Extend `src/server/features/sam/samSystemPrompt.ts`: reply in the language of the user's latest message; state sample size, engines and period for any claim from tracked answers; never generalize to all AI models; call the product's assistant "AI Agent". Implements FR-116 and R19. Depends on T085.
- [x] T090 [US5] (B3) Implement `startAnalysisConversation` and the suggestions in `src/server/features/growth-analysis/services/analysisConversation.ts`, and expose both in `src/serverFunctions/sam.ts`. Implements FR-115 and R19. Depends on T085, T074.
  - **`startAnalysisConversation`** (POST). Input beyond `projectId`: `analysisId`. Output: `{ sessionId }`. Errors: none extra. Cost: Free. No model call.
    - Creates the chat session and title, then calls `SamChatAgent.importTranscript` with one assistant message built by rules: the summary, a table and absolute links. It runs no turn and adds no column.
    - It depends on an unverified point: whether the configured model accepts a history that starts with an assistant message. If not, a short user message ("Show me the results of this analysis") is imported first.
  - **`getAgentSuggestions`** (GET). Input beyond `projectId`: none. Output: `{ questions[] }`. Errors: none extra. Cost: Free
    - Returns up to 4 questions built by rules from current data, with the static list as the fallback.
  - Verify that the analysis belongs to the project and that the session belongs to the user. Links are absolute, because `Markdown.tsx` renders only absolute http(s) links. Test: the imported message holds the ranked actions, and no model is called.
- [x] T091 [US5] (B3) Add "Discuss in AI Agent" to `src/client/features/growth-actions/AnalysisPanel.tsx` and the data-driven suggestions, with the static list as fallback, to `src/client/features/sam/SamConversation.tsx`. Implements FR-115. Depends on T090, T088.
- [x] T092 [US5] (B3) Put "AI Agent" in the Overview group of `src/client/navigation/items.ts` with the URL `/p/$projectId/sam` kept, adjust `src/client/components/Sidebar.tsx`, and replace every visible "SAM" or "Sam". Implements FR-115 and R19 (D-3). Depends on T091, T089.
  - Delete `src/client/features/sam/SamBetaGate.tsx` and `src/client/features/sam/samBetaOptIn.ts` and their uses in `SamChat.tsx` and `SamSidebarPanel.tsx`. Keep the key gate (`SamSetupGate.tsx`). The chat list in `SamSidebarPanel.tsx` needs a way back to the main navigation.
  - Copy to change: `src/client/features/sam/*.tsx`, `src/client/features/every-app/MoveToEveryAppSettings.tsx`, `src/client/features/projects/project-context/shared.tsx`, `src/routes/_app/help/openrouter-api-key.tsx`, `src/server/features/sam/SamChatAgent.ts`, `src/server/features/sam/openseo-fact-sheet.md`, `src/server/features/sam/samSkills.ts` with its test, `src/server/lib/openrouter.ts`, `src/server/mcp/tools/project-context.ts`, the `agent` label in `src/shared/billing-credit-features.ts` and the `why` texts in `everyapp.config.ts`. Grep for the rest. Code identifiers keep "Sam".
- [x] T093 [US5] (B3) Run the US5 section of `specs/002-growth-agent-actions/quickstart.md`, steps 1 and 2. Steps 3 to 5 are [PAID: model] and are left to the user. Covers SC-009. Depends on T092.
  - Nothing is added and no job starts without an approval, and Actions keep working with an invalid key.
  - Done: steps 1 and 2 passed locally with a stub model endpoint, which also played the invalid key. Cards, approve and decline were tried the same way in B3. Steps 3 to 5 are still open for the user, and so is one question in a chat opened from an analysis, because it starts with an assistant message.

**Checkpoint**: Stage 2 is complete.

---

## Phase 8: User Story 6 - Topics from real search demand (Priority: P2, stage 3)

**Goal**: Keywords from Search Console, volume data and competitors become topics with a source and date on every value, a recommendation and an explained score. PRs: C1 (usable over MCP only, intended), C2 (UI and decisions).

**Independent Test**: Build topics for a project with and without Search Console. Confirm that every value shows its source and date (quickstart.md, US6).

- [x] T094 [US6] (C1) Create six tables in `src/db/content-plan.schema.ts` and `src/db/pg/content-plan.schema.ts`, add `cannibalization_days` to `growth_settings` in `src/db/growth-actions.schema.ts` and its pg mirror, register everything, extend `src/db/schema-parity.test.ts` and generate the migration pair. Implements FR-301, FR-304, FR-307, FR-311, SC-005 and R14 to R16. Depends on T031.
  - **`content_topic_builds`**: one row per topic build.
    - `id`: text PK
    - `project_id`: text FK c
    - `status`: text enum. `queued`, `running`, `completed`, `partial`, `interrupted`
    - `instance_id`: text null
    - `grouping_mode`: text enum. `rule`, `model`. Shown to the user
    - `location_code`: integer. Not null, no default. Copied from the project at start
    - `language_code`: text. Not null, no default. Copied from the project at start
    - `search_from`, `search_to`: text null
    - `keyword_count`: integer null
    - `estimated_cost_usd`: real
    - `cap_usd`: real. The server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold and never raises it. `DEFAULT_ANALYSIS_CAP_USD` does not apply
    - `actual_cost_usd`: real default 0
    - `partial_reason`: text enum null. `cap_reached`, `credits`, `source_failed`, `model_failed`, the same enum as `growth_analyses`. A build that runs out of credits writes `partial` with `credits`, because a build is not resumed
    - `error`: text null. An `ErrorCode`
    - `created_by_user_id`: text. No foreign key
    - `created_at`: text
    - `completed_at`: text null
    - Partial unique index on `(project_id)` where `status IN ('queued','running')`.
  - **`content_topics`** (`action_id` is written from C3)
    - `id`: text PK
    - `project_id`: text FK c
    - `name`: text
    - `origin`: text enum. `build`, `user`, `fan_out`
    - `intent`: text null. Existing keyword intent values
    - `status`: text enum default `active`. `active`, `accepted`, `rejected`, `merged`
    - `merged_into_topic_id`: text null. Plain id, no foreign key: the Every App move inserts in rowid order, the Postgres copy reads in primary-key order, and neither guarantees that a merge target comes first. Topics are never deleted one by one, only with their project, so it cannot dangle. Set only with status `merged`, to a topic of the same project. The merged row is kept so action links survive
    - `pinned`: boolean default false
    - `edited_by_user`: boolean default false
    - `recommendation`: text enum. `new_page`, `optimize`, `skip`
    - `reason_key`: text
    - `target_url`: text null
    - `target_url_key`: text null
    - `score`: integer
    - `factor_demand`, `factor_difficulty`, `factor_competitor_gap`, `factor_fit`, `factor_ai_visibility`, `factor_confidence`: real null. Null means missing
    - `action_id`: text null, FK n to growth_actions
    - `created_at`, `updated_at`: text
    - Unique index on `(action_id)`. A null value does not collide.
    - Index on `(project_id, status, score)`.
    - Pinned, rejected, accepted, merged and edited topics are never changed by a refresh.
  - **`content_topic_keywords`**: one row per keyword per project. A null `topic_id` means the keyword is set aside.
    - `id`: text PK
    - `project_id`: text FK c
    - `keyword`: text. Normalized with `normalizeKeyword`
    - `topic_id`: text null, FK n to content_topics
    - `is_main`: boolean default false
    - `placement`: text enum. `rule`, `model`, `user`. `user` is never moved by a refresh
    - `set_aside_reason`: text enum null. `competitor_brand`, `own_brand`, `off_offer`, `user`
    - `search_clicks`: integer null
    - `search_impressions`: integer null
    - `search_position`: real null
    - `search_from`, `search_to`: text null
    - `created_at`, `updated_at`: text
    - Unique index on `(project_id, keyword)`.
    - Index on `(topic_id)`.
    - Volume, difficulty and intent are not stored here. They are joined from the existing `keyword_metrics` table by project, keyword and market.
  - **`content_keyword_sources`**: where each keyword came from. At least one row is mandatory when a keyword is saved.
    - `keyword_id`: text FK c to content_topic_keywords
    - `source`: text enum. `search_console`, `search_volume`, `competitor`, `saved`, `fan_out`, `user`
    - `detail`: text default `''`. Competitor domain, otherwise empty
    - `position`: real null
    - `collected_at`: text
    - Primary key `(keyword_id, source, detail)`.
  - **`content_keyword_pages`**: own pages that rank for a keyword. Replaced on each Search Console refresh.
    - `keyword_id`: text FK c to content_topic_keywords
    - `url_key`: text
    - `url`: text
    - `clicks`: integer
    - `impressions`: integer
    - `position`: real
    - Primary key `(keyword_id, url_key)`.
  - **`content_keyword_fetches`**: log of competitor keyword fetches, so an empty result still counts as fetched.
    - `project_id`: text FK c
    - `competitor_domain`: text
    - `location_code`: integer
    - `language_code`: text
    - `fetched_at`: text
    - `row_count`: integer
    - Primary key `(project_id, competitor_domain, location_code, language_code)`.
  - **`growth_settings`** gains
    - `cannibalization_days`: integer default 90. C1. One of 28, 90, 180
  - Add `content_topic_builds.created_by_user_id` → `DELETED_USER_ID` to `src/server/account-deletion/AccountDeletionRepository.ts` and its test.
- [x] T095 [P] [US6] (C1) Create the enums, filters and result types in `src/types/schemas/contentPlan.ts`, and the credit feature `content_topics` with its label in `src/shared/billing-credit-features.ts`. Implements FR-301 and FR-303. Depends on nothing.
- [x] T096 [US6] (C1) Implement `src/server/features/content-plan/repositories/ContentTopicRepository.ts`: builds, topics, keywords with sources in one batch, pages, fetch log, and the join to `keyword_metrics` by project, keyword and market. Implements FR-301, FR-302, FR-303, SC-005, SC-010 and R14. Depends on T094, T095.
  - A keyword is never saved without a source row. A volume the provider omits is saved as a null `keyword_metrics` row. Compare `fetched_at` as parsed times, because SQLite defaults use a different format. Sums exclude nulls and return the number of keywords without data. Volume and Search Console values are never added.
- [x] T097 [P] [US6] (C1) Implement the pure rule grouping, normalizing and set-aside in `src/server/features/content-plan/services/topicGrouping.ts`. Implements FR-002, FR-304, FR-311 and R15. Depends on T095.
  - Normalize with `normalizeKeyword`. Set aside, recoverable with a reason: `competitor_brand`, `own_brand`, `off_offer` (competitor-only keywords that share no token with the offer vocabulary: context sections, research keywords, prompts, saved keywords, own queries), `user`.
  - Tokens without stopwords, cut to 5-character stems. Process by volume descending, impressions descending, text ascending. A keyword joins the first topic with the same intent class and either the same own best page or a token Jaccard ≥ 0.6.
  - Keywords with `placement='user'` and topics that are pinned, rejected, accepted, merged or edited are never changed.
- [x] T098 [P] [US6] (C1) Implement the pure recommendation, cannibalization and score in `src/server/features/content-plan/services/topicScoring.ts`. Implements FR-112, FR-302, FR-312, FR-313 and R15. Depends on T095.
  - `skip`: best own page at position ≤ 3 with no cannibalization. `optimize`: an own page with impressions. `new_page`: no own page. Cannibalization: two or more own pages with impressions for one query in the chosen period (28, 90 or 180 days, default 90).
  - Score `= round(100 × S × (0.6 + 0.4·C))` with `S = 0.35·demand + 0.15·(1 − difficulty/100) + 0.20·competitor gap + 0.15·offer fit + 0.15·AI visibility`. Demand is the larger of normalized volume and normalized impressions, not their sum. Missing factors use 0.5 and lower the confidence as in T002.
- [x] T099 [US6] (C1) Implement the optional model grouping in `src/server/features/content-plan/services/topicModelGrouping.ts`: batches of 150 keywords plus the existing topic names, output maps keyword ids to topics. Implements FR-002, FR-302, FR-311 and R9, R15. Depends on T097.
  - Missing or invalid ids fall back to the rule. The model may mark off-offer. It never supplies volume, difficulty or position.
- [x] T100 [US6] (C1) Implement `buildTopicBrief` in `src/server/features/content-plan/services/topicBrief.ts`: keywords with data, intent, related prompts, fan-out queries, question keywords and knowledge excerpts (`src/server/features/knowledge/services/knowledgeExcerpts.ts`). Implements FR-306 and R16. Depends on T096.
  - Every empty part is named as missing. The brief is in the project's market language. It ships in C1 because `get_content_topics` with `topicId` returns it; saving it as a `brief` version comes in C3. The fan-out part comes from topic keywords with source `fan_out`, so it is named as missing until F2. C1 does not need F1.
- [x] T101 [US6] (C1) Implement `src/server/features/content-plan/services/ContentTopicService.ts`: `estimateBuild`, `startBuild`, `getTopics`, `getTopic` and the stale takeover. Implements FR-003, FR-006, FR-007, FR-303, FR-307, FR-308 and R14, R15. Depends on T096, T097, T098, T100.
  - The estimate uses `dataforseoPricing` (Labs `0.012 + n × 0.00012` per call, Ads `0.09` per call) over stale keywords only, plus the model grouping maximum with a key. Data is current if `fetched_at` is within 30 days. The cap of a build is the server's current estimate at start; `DEFAULT_ANALYSIS_CAP_USD` does not apply.
  - A second start gives `CONFLICT`. The takeover `growthJobStopped(env, instance_id, created_at)` runs in `getTopics`, `get_content_topics`, `estimateBuild` and before a start, and writes `interrupted`.
- [x] T102 [US6] (C1) Add job kind `topicBuild` (field `buildId`, with customer) in `src/server/workflows/growthJobs.ts` and `src/server/workflows/GrowthJobWorkflow.ts`, with the handler in `src/server/features/content-plan/services/topicBuildJob.ts`. Implements FR-003, FR-302, FR-307, FR-310, FR-311 and R14, R15. Depends on T101, T099.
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
  - **Stale takeover**: the job could not start, failed unexpectedly, or was taken over by `growthJobStopped(env, instance_id, created_at)`, so the build becomes `interrupted` and `error` holds the code. The takeover runs on `getContentTopics`, `get_content_topics`, `estimateTopicBuild` and before a start. A build is not resumed: a new build is the resume, and saved metrics and logged competitor fetches are still current, so they are not bought again. Model grouping may run again in a new build. A refresh of the Search Console period (28, 90 or 180 days) repeats only the free step and is not a job.
  - **Statuses**: `queued → running → completed | partial | interrupted`. All three end states are final. `partial` means the build finished with the cap reached, credits exhausted, or a source or model failure. `partial_reason` uses the same enum as `growth_analyses` (`cap_reached`, `credits`, `source_failed`, `model_failed`). A topic build that runs out of credits writes `partial` with `credits`, because it is not resumed.
  - `collect-stored` reads saved and research keywords in C1. The fan-out read is added in T134, because PR C1 does not depend on F1.
- [x] T103 [US6] (C1) Add tests in `src/server/features/content-plan/services/topicBuildJob.test.ts`, mocking only the DataForSEO, Google and model boundaries. Covers FR-302, FR-304, FR-307, FR-310, SC-005, SC-009 and SC-010. Depends on T102.
  - No paid step starts when its cost would pass the cap, and the build ends `partial` with `cap_reached` and its results kept. Credits exhausted ends `partial` with `credits`.
  - A second build straight after the first buys nothing, including for empty competitor results and null volumes.
  - A missing volume stays null, is left out of sums and is counted. Every saved keyword has a source and a date.
  - Pinned, rejected, merged and edited topics and user-placed keywords survive a build. Search Console alone, competitors alone and saved keywords alone each give topics.
- [x] T104 [US6] (C1) Add `build_content_topics` and `get_content_topics` in `src/server/mcp/tools/content-plan-tools.ts` and register them in `src/server/mcp/server.ts`. Implements FR-206, FR-308, SC-009 and R21. Depends on T102.
  - **`build_content_topics`**. Inputs beyond `projectId`: `maxCostUsd?`. Output: the estimate, or `{ buildId }`. Annotations: paid. Billing: paid (keyword data and optional model grouping). Confirmation: `maxCostUsd`.
    - C1 is usable over MCP only; C2 adds the app. This is intended. The estimate, `maxCostUsd` and cap rules are complete in C1.
  - **`get_content_topics`**. Inputs beyond `projectId`: filters, `topicId?`, paging. Output: same values as the app and its CSV. Annotations: readOnly. Billing: free. Confirmation: none.
    - With `topicId` it returns one topic with its keywords, pages, cannibalization, prompts and brief.
- [x] T105 [US6] (C1) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for the two topic tools (R22), and add topic grouping to the OpenRouter `why` texts in `everyapp.config.ts`. Depends on T104.
- [x] T106 [US6] (C2) Implement `updateTopic` and `refreshSearchData` in `src/server/features/content-plan/services/ContentTopicService.ts`. Implements FR-304, FR-312 and R15, R16. Depends on T105.
  - Merge: the source topic becomes `merged` with `merged_into_topic_id` of the same project, and the row stays with its action. If both topics have an action or article, the caller must name `keepActionId`, else `CONFLICT`. Split: existing links stay with the original topic. `moveKeywords` with `topicId: null` sets aside with reason `user`.
  - `refreshSearchData` stores `cannibalization_days`, repeats only the free Search Console step and replaces `content_keyword_pages`.
  - Test in `src/server/features/content-plan/services/ContentTopicService.test.ts`: merge keeps the action link, the ambiguous merge gives `CONFLICT`, and the decisions survive `refreshSearchData`.
- [x] T107 [US6] (C2) Add six server functions in `src/serverFunctions/contentPlan.ts` with schemas in `src/types/schemas/contentPlan.ts`. Implements FR-004, FR-301, FR-303, FR-304, FR-307, FR-312 and FR-315. Depends on T106.
  - **`estimateTopicBuild`** (GET). Input beyond `projectId`: none. Output: Cost, and the counts of fresh and stale keyword data. Errors: none extra. Cost: Free
    - Uses the DataForSEO price table (Labs `0.012 + n × 0.00012` per call, Ads `0.09` per call). At the limits (1,000 Search Console queries, 5 competitors with 200 keywords each, 2,000 keywords per project) that is about $0.28 for metrics and $0.18 for competitors at raw cost, plus model calls. Keywords whose metrics were fetched in the last 30 days (fresh) are not bought again, and a keyword the provider omits is stored as a null row so it is not bought again. A refresh straight after a build estimates 0 for data.
  - **`startTopicBuild`** (POST). Input beyond `projectId`: `maxCostUsd`. Output: `{ buildId }`. Errors: `INSUFFICIENT_CREDITS`, `VALIDATION_ERROR` (estimate above `maxCostUsd`). Cost: Paid. DataForSEO keyword data and optional model grouping, credit feature `content_topics`.
    - Needs the confirmed `maxCostUsd`. The cap of a build is the server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold: a larger value never raises the cap, and `DEFAULT_ANALYSIS_CAP_USD` applies to analyses only. The cap is checked before each purchase and results are saved after each batch. If the current estimate is above `maxCostUsd` the start is refused with `VALIDATION_ERROR` and the client refetches the estimate. A build that runs out of credits ends as `partial` with `partial_reason` `credits`, because a build is not resumed. Only one build can be active, a second start returns `CONFLICT`. Without a model key the grouping is "Simple grouping" by rules. The market is the project's `location_code` and `language_code`, and the response of `getContentTopics` shows it.
  - **`getContentTopics`** (GET). Input beyond `projectId`: `status?, recommendation?, intent?, source?, q?, sort?`. Output: `{ topics[], setAside[], market, build, searchPeriod, missing[] }`. Errors: none extra. Cost: Free. Never buys data.
    - `status` is `active`, `accepted`, `rejected` or `merged`. `recommendation` is `new_page`, `optimize` or `skip`. `intent` uses the existing keyword intent values. `source` is one of `search_console`, `search_volume`, `competitor`, `saved`, `fan_out` or `user`. `setAside[]` lists keywords set aside with the reason `competitor_brand`, `own_brand`, `off_offer` or `user`. `build.grouping_mode` is `rule` or `model`. `missing[]` names an unconnected source. Volume, difficulty and intent come from `keyword_metrics` and Search Console values come from the topic keywords. They carry their own dates and are never added together.
  - **`getContentTopic`** (GET). Input beyond `projectId`: `topicId`. Output: Keywords, pages, cannibalization, prompts and brief. Errors: none extra. Cost: Free
    - Includes cannibalization (two or more own pages with impressions for one query in the chosen period) and the brief from `buildTopicBrief`, which names every empty part.
  - **`refreshTopicSearchData`** (POST). Input beyond `projectId`: `days: 28|90|180`. Output: `{ refreshed }`. Errors: none extra. Cost: Free. Repeats only the Search Console step.
  - **`updateContentTopic`** (POST). Input beyond `projectId`: A discriminated `action`: `pin`, `unpin`, `reject`, `restore`, `rename`, `merge{ intoTopicId, keepActionId? }`, `split{ keywordIds, name }`, `moveKeywords{ keywordIds, topicId|null }`. Output: The changed topic or topics. Errors: `CONFLICT` for a merge of two topics that each have an action or article without `keepActionId`. Cost: Free
    - A user decision (pinned, rejected, accepted, merged, edited, or keywords with `placement` of `user`) survives every later build and refresh. A merged topic stays as a row with status `merged` and keeps its action. Splitting leaves existing links with the original topic. Accepting is `acceptContentTopics`, not an action of this function. A topic moves from `accepted` or `rejected` back to `active`. Un-accepting uses `removePlanItem`, and `restore` handles `rejected`.
- [x] T108 [US6] (C2) Add `update_content_topic` in `src/server/mcp/tools/content-plan-tools.ts` and register it in `src/server/mcp/server.ts`. Implements FR-206, FR-308 and R21. Depends on T106.
  - **`update_content_topic`**. Inputs beyond `projectId`: same discriminated `action` input as the app (C3 adds `accept`, `move`, `capacity`, `unaccept`). Output: topic. Annotations: not read-only. Billing: free. Confirmation: none.
    - From C3 it also accepts `accept`, `move`, `capacity` and `unaccept { topicId }`. `unaccept` calls the same service as the app's `removePlanItem`: it deletes the plan item, sets the topic back to `active` and refills the calendar. The action is unchanged and the topic keeps its `action_id`, so accepting again links the same action. A started article is not touched. The result is `{ topicId, actionId: string | null }`. That extends an existing tool, so it needs no bump by itself.
  - C2 ships the operations `pin`, `unpin`, `reject`, `restore`, `rename`, `merge`, `split` and `moveKeywords`. The C3 operations come in T125.
- [x] T109 [US6] (C2) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `update_content_topic` (R22). Depends on T108.
- [x] T110 [P] [US6] (C2) Build `src/client/features/content/plan/TopicsTable.tsx`: main keyword, total volume with the count of keywords without data, difficulty, intent, position, demand sources with dates, recommendation and score; market, period and "Simple grouping" labels; build and refresh with cost confirmation; the set-aside list with recover; search, filters, sorting and CSV. Implements FR-004, FR-005, FR-301, FR-302, FR-303, FR-307, FR-311, FR-312, FR-313 and FR-315. Depends on T107.
  - Estimated volume and Search Console values are visibly different. "no data" sorts as missing, not as 0. Without Search Console the page says that the project's own data is missing.
- [x] T111 [P] [US6] (C2) Build `src/client/features/content/plan/TopicSheet.tsx`: all keywords with sources and dates, competing own pages, competitor positions, related prompts, score factors, the brief, and pin, reject, rename, merge, split and move. Implements FR-304, FR-306, FR-312, FR-313 and FR-315. Depends on T107.
- [x] T112 [US6] (C2) Add the Topics tab and rename the existing list to Library in `src/client/features/content/ContentPage.tsx`, extend the `tab` enum of `contentSearchSchema` in `src/types/schemas/content.ts`, keep old `?tab=` links working, and add the query options to `src/client/features/content/queries.ts`. Implements FR-315. Depends on T110, T111.
- [x] T113 [US6] (B1 or C2, the later one) Read content topics as the `content_topics` source in `src/server/features/growth-analysis/services/analysisCandidates.ts`. Implements FR-110 and R8. Depends on T106, T071.
  - Ships with the later of B1 and C2, and that PR includes it. If C2 is first, leave this task open and merge C2 without it. A topic with an action uses that action's key; `skip`, `rejected` and `merged` topics give no candidate.
- [x] T114 [US6] (C2) Run the US6 section of `specs/002-growth-agent-actions/quickstart.md` with seeded `keyword_metrics` and `content_keyword_fetches`, and `verify-local-mcp` for the three topic tools. Real builds are [PAID: keyword data] and are left to the user. Covers SC-005, SC-009 and SC-010. Depends on T112, T103, T109.
  - A build of 2,000 seeded keywords finishes in under 10 minutes.
  - Done without keys or Search Console: 2,000 seeded keywords built in about 4 s on local D1, and the next estimate was 0. Decisions survived a rebuild. The three tools were called over raw JSON-RPC; the consumer probe and real builds are paid and left to the user.

**Checkpoint**: Topics work in the app and over MCP, with and without a key and with and without Search Console.

---

## Phase 9: User Story 7 - Plan and hand over topics (Priority: P2, stage 3)

**Goal**: Accepted topics land on a calendar that respects the monthly capacity, each with exactly one action, and open the article wizard with the brief. PR: C3.

**Independent Test**: Set the monthly capacity to 4 and accept 6 topics. Confirm that 4 land in the first month and 2 in the next, and open one in the wizard (quickstart.md, US7).

- [x] T115 [US7] (C3) Add `content_plan_items` to `src/db/content-plan.schema.ts` and `src/db/pg/content-plan.schema.ts`, add `monthly_capacity` to `growth_settings` and `topic_id` to `growth_action_sources` in `src/db/growth-actions.schema.ts` and its pg mirror, extend `src/db/schema-parity.test.ts` and generate the migration pair. Implements FR-305, FR-314 and R16. Depends on T114, T053.
  - **`content_plan_items`**: a topic that was accepted into the plan. The plan status is derived, not stored.
    - `id`: text PK
    - `project_id`: text FK c
    - `topic_id`: text FK c to content_topics. Unique. One plan item per topic
    - `author_user_id`: text null. No foreign key. Set to null on account deletion
    - `due_date`: text
    - `placed_by`: text enum. `rule`, `user`. `user` items stay when the calendar is refilled
    - `created_at`, `updated_at`: text
    - Index on `(project_id, due_date)`.
  - **`growth_settings`** gains
    - `monthly_capacity`: integer null. C3. 1 to 60. The UI shows 4 when null
  - **`growth_action_sources`** gains
    - `topic_id`: text null, FK n to content_topics. C3
    - with its own index.
  - Add `content_plan_items.author_user_id` → null to `src/server/account-deletion/AccountDeletionRepository.ts` and its test.
- [x] T116 [P] [US7] (C3) Implement the pure `fillCalendar` in `src/server/features/content-plan/services/calendarFill.ts`, with tests in `src/server/features/content-plan/services/calendarFill.test.ts`. Implements FR-314 and R16. Depends on nothing.
  - Items with `placed_by='user'`, or with a started article, stay. The rest are ordered by score descending, then topic name, and go to the first month from the current one with a free slot, with dates spread evenly over the days left.
  - Tests: capacity 4 with 6 items gives 4 and 2; a user-placed item never moves and uses a slot; the same input gives the same dates.
- [x] T117 [US7] (C3) Implement `src/server/features/content-plan/repositories/ContentPlanRepository.ts` and `src/server/features/content-plan/services/ContentPlanService.ts`: accept, remove, move, capacity, plan and overview. Implements FR-001, FR-305, FR-314, FR-315 and R16. Depends on T115, T116, T023.
  - Accept creates the plan item and exactly one Content or Optimize action as `open` through `upsertCandidates`, linked both ways through `content_topics.action_id`, with the keys of T003 (`content:topic:<topicId>` or `optimize:page:<urlKey>`). An existing action with the same key is linked instead, and one that is still `proposed` moves to `open`.
  - The plan status (`planned`, `writing`, `ready`, `published`, `dropped`) is derived from the action and the content item. `fillCalendar` runs on accept, un-accept, capacity change and refresh. The author is validated against current members.
  - Without Search Console the overview returns impressions null with the reason.
- [x] T118 [US7] (C3) Read topic sources in `src/server/features/growth-actions/services/importFindings.ts` (`topic:<id>`), so a topic's action refreshes and completes when its article is published. Implements FR-212, FR-305 and FR-315. Depends on T117.
- [x] T119 [US7] (C3) Start writing from a topic in `src/server/features/growth-actions/services/actionSteps.ts` (`startActionContent`) and save the output of `buildTopicBrief` as a `brief` version through `ContentService` (`src/server/features/content/services/ContentService.ts`). Implements FR-215, FR-306 and R16. Depends on T118, T045, T100.
- [x] T120 [US7] (C3) Add tests in `src/server/features/content-plan/services/ContentPlanService.test.ts`. Covers FR-305, FR-314 and FR-315. Depends on T119.
  - Accepting twice, and accepting when an action for the target exists, leave one action. Un-accept keeps `action_id`, and accepting again links the same action. A published item shows as published on topic, plan item and action. A user-moved item keeps its date after a capacity change.
- [x] T121 [US7] (C3) Add six server functions in `src/serverFunctions/contentPlan.ts` with schemas in `src/types/schemas/contentPlan.ts`. Implements FR-004, FR-305, FR-314 and FR-315. Depends on T119.
  - **`getContentPlan`** (GET). Input beyond `projectId`: `from?, to?, q?`. Output: `{ capacity, items[] }`. Errors: none extra. Cost: Free
  - **`acceptContentTopics`** (POST). Input beyond `projectId`: `topicIds[]`. Output: `{ accepted, linked }`. Errors: none extra. Cost: Free
    - An accepted topic creates exactly one Content or Optimize action as `open`, linked both ways through `content_topics.action_id`. If an action with the same R1 key exists, it is linked instead, and a linked action that is still `proposed` moves to `open`. It creates the plan item and runs `fillCalendar`.
  - **`removePlanItem`** (POST). Input beyond `projectId`: `planItemId`. Output: `{ topicId, actionId: string | null }`. Errors: none extra. Cost: Free
    - Deletes the plan item, sets the topic back to `active` and refills the calendar (`fillCalendar`). It returns `{ topicId, actionId }`, where `actionId` is the topic's `action_id` or null. The action is unchanged and the topic keeps `action_id`, so accepting again links the same action. The user can dismiss the action separately. A started article is not touched. `{ accepted, linked }` belongs only to `acceptContentTopics`. Over MCP, `update_content_topic` has the operation `unaccept { topicId }` (C3), which calls the same service.
  - **`updatePlanItem`** (POST). Input beyond `projectId`: `planItemId, dueDate?, authorUserId?`. Output: The item. Errors: none extra. Cost: Free
    - A manual date sets `placed_by` to `user`, so a calendar refresh leaves it in place.
  - **`setPlanCapacity`** (POST). Input beyond `projectId`: `perMonth`. Output: The plan. Errors: none extra. Cost: Free
    - `perMonth` is 1 to 60. The shown default is 4. It reruns `fillCalendar`.
  - **`getContentPlanOverview`** (GET). Input beyond `projectId`: `from, to`. Output: Impressions (or null with a reason), plan results and best pages. Errors: none extra. Cost: Free
    - The plan status is derived from the action and content item (`planned`, `writing`, `ready`, `published`, `dropped`) and is not stored.
- [x] T122 [P] [US7] (C3) Build `src/client/features/content/plan/PlanCalendar.tsx`: capacity (1 to 60, shown default 4), months with topic, author, due date and status, move, remove, open in the wizard, a list view with search, filters and CSV. Implements FR-004, FR-314 and FR-315. Depends on T121.
- [x] T123 [P] [US7] (C3) Build `src/client/features/content/plan/ContentOverviewTab.tsx`: impressions, plan results and best pages with their period, and the Search Console gap explained. Implements FR-007, FR-315 and SC-010. Depends on T121.
- [x] T124 [US7] (C3) Add the Overview and Plan tabs to `src/client/features/content/ContentPage.tsx` and `contentSearchSchema` in `src/types/schemas/content.ts`, and Accept, Un-accept and Write to `src/client/features/content/plan/TopicsTable.tsx` and `src/client/features/content/plan/TopicSheet.tsx`. Implements FR-305 and FR-315. Depends on T122, T123.
- [x] T125 [US7] (C3) Add `get_content_plan` in `src/server/mcp/tools/content-plan-tools.ts`, register it in `src/server/mcp/server.ts`, and extend `update_content_topic` with `accept`, `move`, `capacity` and `unaccept { topicId }`, which call the same service. Implements FR-206, FR-308 and R21. Depends on T119.
  - **`get_content_plan`**. Inputs beyond `projectId`: `from?, to?`. Output: plan items. Annotations: readOnly. Billing: free. Confirmation: none.
  - `unaccept` returns `{ topicId, actionId: string | null }`. CSV and MCP return the same values, sources and dates.
- [x] T126 [US7] (C3) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `get_content_plan` (R22). Depends on T125.
- [x] T127 [US7] (C3) Run the US7 section of `specs/002-growth-agent-actions/quickstart.md` and `verify-local-mcp` for `get_content_plan` and the new `update_content_topic` operations. Covers SC-005 and SC-012. Depends on T124, T120, T126.
  - Done on local D1 with seeded topics and no DataForSEO, Google or model calls. `get_content_plan` and the four new operations were called over raw JSON-RPC; the consumer probe starts a model and is left to the user. The wizard was opened up to the brief step.

**Checkpoint**: Topics lead to planned, written and published articles with one action each.

---

## Phase 10: User Story 8 - Fan-out queries (Priority: P2, stage 3)

**Goal**: Queries that engines return with an answer are stored, listed with coverage and can join the content plan. PRs: F0 (method and script, no run), F1 (storage), F2 (page and tools).

**Independent Test**: Use a run that contains one answer with queries and one without. Confirm that the first stores its queries, the second reads "not collected", and that a query can be added to the plan (quickstart.md, US8).

### PR F0: comparison method and script (startable at once, no run)

- [x] T128 [P] [US8] (F0) **Startable at once, depends on nothing.** Write `docs/maintainers/fan-out-comparability.md` with the method and the pass rule, before any call exists. Implements FR-405 and R18.
  - 30 tracked prompts, ChatGPT, same market. Arm A is the current request, arm B adds `force_web_search`. 5 repeats each, interleaved within 24 hours. Compare mention rate and citation rate per prompt.
  - Pass: for both rates, the mean B−A difference lies inside the 95% range of A-vs-A differences (bootstrap over prompts), and the 95% interval of B−A lies within ±5 points. Not proven, or stopped early, means the setting stays off. The result covers ChatGPT only. Results are added only after the approved run.
- [x] T129 [P] [US8] (F0) **Startable at once, depends on nothing.** Write `scripts/fan-out-comparability.ts` and its `package.json` script, modelled on `scripts/brand-lookup-cost-profile.ts`, with a dry run. **No live run.** Implements FR-405 and R18.
  - `--confirmLive=true` is required and CI is refused. The dry run prints the plan and cost without a call. Arm A is the output of `aiTrackingTaskBody` in `src/server/lib/dataforseo/ai-tracking.ts`. Export `aiTrackingTaskBody` (private today) with no behaviour change. Arm B adds `force_web_search: true`. Score with `parseDataforseoAnswer` and `matchAiBrand`.
  - Write a local JSONL file and nothing to the database. Continue from the file without paying again. Never retry a call, because a lost reply may have been charged.
  - Hard limit on billed cost: before each call check `spent + cost of all calls in flight + highest price seen ≤ 1.25`. A call with no known cost counts as charged.
  - Paired probe first: one A and one B call with the same prompt. Stop and ask if B is rejected or either call costs more than $0.004. Use the direct provider key. Verify that the script runner resolves the provider access module, without a live call.

### PR F1: storage (startable at once, early is better)

- [x] T130 [US8] (F1) **Startable at once, depends on nothing. Ship early, because history starts here.** Add `ai_fan_out_queries` to `src/db/ai-visibility.schema.ts` and `src/db/pg/ai-visibility.schema.ts` and generate the migration pair. Implements FR-401, FR-406 and R17.
    - `id`: text PK
    - `observation_id`: text FK c to ai_observations
    - `query`: text. At most 500 characters, NUL removed
    - `query_key`: text. Normalized form
    - `position`: integer
    - Unique index on `(observation_id, query_key)`.
    - Index on `(query_key)`.
    - At most 20 rows per observation.
    - Pruning answers after 13 months removes their rows through the cascade.
- [x] T131 [US8] (F1) Read `fan_out_queries` in `parseLlmResponseAnswer` and `parseDataforseoAnswer` in `src/server/features/ai-visibility/providers/dataforseoEvidence.ts`, and store them in `persistAnswer` (`src/server/features/ai-visibility/repositories/AiVisibilityRepository.ts`) through `src/server/features/ai-visibility/repositories/aiFanOutRepository.ts`. Implements FR-401, FR-402, FR-405 and R17. Depends on T130.
  - At most 20 queries per answer, 500 characters each, NUL removed, unique per answer by `query_key`. A missing, null, empty or malformed field stores nothing and never fails the answer. **Request settings stay unchanged.** Saving the same answer twice leaves one set of rows.
- [x] T132 [US8] (F1) Extend `src/server/features/ai-visibility/providers/dataforseoEvidence.test.ts` and add one storage test through the collection path. Covers FR-401, FR-402 and SC-010. Depends on T131.
  - One fixture with queries stores them, one without stores none and the answer is still saved.

### PR F2: page, export and add to plan

- [x] T133 [US8] (F2) Implement `src/server/features/ai-visibility/services/aiFanOut.ts` with the reads in `src/server/features/ai-visibility/repositories/aiFanOutRepository.ts`, `AI_FAN_OUT_ENGINES` in `src/shared/ai-visibility.ts`, and the schemas in `src/types/schemas/fanOut.ts`. Implements FR-402, FR-403, FR-406 and R17. Depends on T131, T106.
  - Coverage X of Y is answers with at least one row ÷ answered answers, per engine. Prompt, engine and date come from joins. Google AI Overview and AI Mode start as unsupported.
- [x] T134 [US8] (F2) Add the query to a topic in `src/server/features/content-plan/services/ContentTopicService.ts`, and read `ai_fan_out_queries` in the `collect-stored` step of `src/server/features/content-plan/services/topicBuildJob.ts`. Implements FR-310, FR-404 and R15, R17. Depends on T133.
  - The query becomes one `content_topic_keywords` row with source `fan_out`, joined to a matching topic or opening a new one with origin `fan_out`. The unique index on `(project_id, keyword)` makes a second add return `alreadyAdded: true`. The calendar is not touched.
  - Approved by the user on 2026-12-03: a build reads fan-out queries from the last 90 days and stops collecting them once the project holds 500 fan-out keywords (`FAN_OUT_DAYS` and `MAX_FAN_OUT_KEYWORDS` in `src/server/features/content-plan/services/topicFanOut.ts`).
- [x] T135 [US8] (F2) Add tests in `src/server/features/ai-visibility/services/aiFanOut.test.ts`. Covers FR-402, FR-404, FR-406 and SC-010. Depends on T134.
  - One of two answers with queries gives coverage 1 of 2. An unsupported engine is labelled and never counted as 0. Two adds leave one keyword with source `fan_out`.
- [x] T136 [US8] (F2) Add two server functions in `src/serverFunctions/fanOut.ts`. Implements FR-004, FR-403 and FR-404. Depends on T134.
  - **`getFanOutQueries`** (GET). Input beyond `projectId`: `engine?, promptId?, from?, to?, q?, sort?`. Output: `{ coverage[{ engine, supported, collected, answered }], rows[] }`. Errors: none extra. Cost: Free. Reads stored queries only.
    - "collected" means an answer has at least one stored query row. A missing or empty field reads "not collected" and is excluded from counts. Coverage is answers with rows out of answered answers. Engines that do not provide queries (Google AI Overview and AI Mode at the start) show `supported: false` and the label "This engine does not provide queries". The list of engines that provide them is `AI_FAN_OUT_ENGINES`.
  - **`addFanOutQuery`** (POST). Input beyond `projectId`: `query`. Output: `{ topicId, alreadyAdded }`. Errors: none extra. Cost: Free
    - Stores the query as a topic keyword with source `fan_out`, and joins it to a matching topic or opens a new one. The calendar follows only when the topic is accepted. A second add of the same query returns `alreadyAdded: true`.
    - Adding to the plan means adding a topic (FR-404).
- [x] T137 [US8] (F2) Build `src/client/features/ai-visibility/FanOutQueries.tsx` and the route `src/routes/_app/p/$projectId/ai-visibility/fan-out.tsx`, and link it from `src/client/navigation/items.ts`. Implements FR-004, FR-402, FR-403, FR-404 and FR-406. Depends on T136.
  - Columns: query, prompt, engine, number of answers, last date. Show coverage per engine, "not collected", "This engine does not provide queries" and the date collection started. Search, filters, CSV and Add to plan.
- [x] T138 [US8] (F2) Add `get_fan_out_queries` and `add_fan_out_query` in `src/server/mcp/tools/fan-out-tools.ts` and register them in `src/server/mcp/server.ts`. Implements FR-206, FR-404 and R21. Depends on T134.
  - **`get_fan_out_queries`**. Inputs beyond `projectId`: filters, paging. Output: coverage and rows. Annotations: readOnly. Billing: free. Confirmation: none.
  - **`add_fan_out_query`**. Inputs beyond `projectId`: `query`. Output: `{ topicId, alreadyAdded }`. Annotations: not read-only. Billing: free. Confirmation: none.
- [x] T139 [US8] (F2) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for the two fan-out tools (R22). Depends on T138.
- [x] T140 [US8] (F2) Run the free checks of the US8 section of `specs/002-growth-agent-actions/quickstart.md` and `verify-local-mcp` for both tools. Covers SC-005 and SC-010. Depends on T137, T135, T132, T139.
  - The object returned by `aiTrackingTaskBody` is unchanged. The comparison is not part of this check.

**Checkpoint**: Stage 3 is complete. The page is announced only after one real response confirmed the field (T163).

---

## Phase 11: User Story 9 - Impact after an action (Priority: P3, stage 4)

**Goal**: Completed actions are compared at 2, 4 and 8 weeks with their recorded baseline and become measured. PR: D1. The baseline, the before-values and the reader already shipped in stage 1 with A2 (T018, T026, T027, T028, T029).

**Independent Test**: Complete an action with a linked prompt and page. Check the recorded baseline and the comparisons at 2, 4 and 8 weeks (quickstart.md, US9).

- [x] T141 [US9] (D1) Add steps 4 and 5 of `impactCapture` in `src/server/features/growth-actions/services/impactCaptureJob.ts` and the comparison in `src/server/features/growth-actions/services/impactCapture.ts`. Implements FR-501, FR-503, FR-504, SC-006 and R13. Depends on T028, T041.
  - For each due row write `compared`, or `not_enough_data` with `too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed` or `reopened`. Minimum per side: prompt 3 answers with only engines present on both sides; page 50 impressions on at least one side, and position needs impressions on both; keyword 1 check on each side.
  - The first `compared` row moves the action `done` → `measured` through the guarded batch, with reason `measured` and actor `system`. Later checkpoints are still added. Search Console rows wait for `search_finalized_at`. No paid collection is started.
- [x] T142 [US9] (D1) Implement `src/server/features/growth-actions/services/ImpactService.ts` on `ImpactRepository`: all actions with a baseline, with before, after and change per metric and checkpoint. Implements FR-004, FR-501 and FR-502. Depends on T141.
  - Superseded baselines stay readable as history. A removed target keeps its label.
- [x] T143 [US9] (D1) Extend `src/server/features/growth-actions/services/impactCapture.test.ts`. Covers FR-501, FR-503, FR-504, SC-006, SC-010 and SC-011. Depends on T142.
  - Backdated completions give `compared` at 2, 4 and 8 weeks over equal windows. No data gives the reason and no provider call. A repeated run writes nothing new. A deleted prompt keeps earlier results. A measured action that is completed again has two baselines.
- [x] T144 [US9] (D1) Add `getGrowthImpact` in `src/serverFunctions/growthActions.ts` with its schema in `src/types/schemas/growthActions.ts`. Implements FR-004 and FR-501. Depends on T142.
  - **`getGrowthImpact`** (GET). Input beyond `projectId`: `actionId?, status?, q?`. Output: Rows with before, after and change per metric and checkpoint. Errors: none extra. Cost: Free. Reads stored measurements.
    - The metrics are `ai_visibility`, `ai_citation_rate`, `gsc_clicks`, `gsc_impressions`, `gsc_position` and `rank_position`. The checkpoints are 2, 4 and 8 weeks. Each row is `compared` or `not_enough_data` with a reason (`too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed`, `reopened`) or `pending`. The wording is "change after the action", never "caused". The stage 4 `measured` status itself is part of the spec's stage 4 scope.
- [x] T145 [US9] (D1) Build `src/client/features/growth-actions/ImpactTable.tsx`, mount the Impact tab in `src/client/features/growth-actions/ActionsPage.tsx` and the checkpoints in `src/client/features/growth-actions/ActionSheet.tsx`. Implements FR-004, FR-005, FR-501, FR-502 and FR-503. Depends on T144.
  - The wording is "change after the action". No colour, arrow or text says "caused" or promises growth. "Not enough data" shows its reason, and provisional values are marked.
- [x] T146 [US9] (D1) Add `get_action_impact` in `src/server/mcp/tools/growth-impact-tools.ts` and register it in `src/server/mcp/server.ts`. Implements FR-206 and R21. Depends on T142.
  - **`get_action_impact`**. Inputs beyond `projectId`: `actionId?`. Output: comparisons. Annotations: readOnly. Billing: free. Confirmation: none.
- [x] T147 [US9] (D1) Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `get_action_impact` (R22). Depends on T146.
- [x] T148 [US9] (D1) Run the US9 section of `specs/002-growth-agent-actions/quickstart.md` and `verify-local-mcp` for `get_action_impact`. Turn off every tracker schedule or run without DataForSEO credentials before triggering the cron. Covers SC-006 and SC-010. Depends on T145, T143, T147.
  - Check that the SQL query for SC-006 on `growth_action_measurements` works.

**Checkpoint**: Completed actions show what changed after them, without paid collection.

---

## Phase 12: User Story 10 - Scheduled analysis and external agents (Priority: P3, stage 4)

**Goal**: A weekly or monthly analysis, off by default, with visible skips and an in-app indicator, and a journey that works over MCP only. PR: D2.

**Independent Test**: Enable the weekly schedule, let one run come due, then work the result over MCP only (quickstart.md, US10).

**BLOCKED by D-5**: the default analysis cap is an open user decision. No D2 task starts before the user has set it.

- [ ] T149 [US10] (D2) **BLOCKED by D-5, needs the user, [PAID: model].** The user decides the default cap from the stored `growth_analyses.actual_cost_usd` of real analyses on 2 or 3 projects; the runs of T170 may be used. Then set `DEFAULT_ANALYSIS_CAP_USD` in `src/shared/growth-analysis-cost.ts`. Implements FR-102 and R8, R20. Depends on T083, T170.
  - An agent does not run the measurements. From then on a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)`.
- [ ] T150 [US10] (D2) **BLOCKED by D-5.** Add the schedule columns to `growth_settings` in `src/db/growth-actions.schema.ts` and `src/db/pg/growth-actions.schema.ts`, with the index on `(analysis_interval, analysis_next_run_at)`, and generate the migration pair. Implements FR-101, FR-505 and R20. Depends on T149.
    - `analysis_interval`: text enum default `off`. D2. `off`, `weekly`, `monthly`
    - `analysis_cap_usd`: real null. D2. Required when `analysis_interval` is not `off`
    - `analysis_next_run_at`: text null. D2
    - `analysis_enabled_by_user_id`: text null. D2. No foreign key. Set to null on account deletion
  - Add `analysis_enabled_by_user_id` → null to `src/server/account-deletion/AccountDeletionRepository.ts` and its test. The schedule stays on.
- [ ] T151 [US10] (D2) **BLOCKED by D-5.** Implement `runScheduledGrowthAnalyses(env)` in `src/server/features/growth-analysis/services/scheduledGrowthAnalysis.ts`, following `src/server/features/ai-visibility/services/scheduledAiVisibility.ts`, and add it to the 5-minute cron in `src/server.ts` inside `withPgClient`. Implements FR-101, FR-102, FR-505 and R20. Depends on T150.
  - Bounded due query, conditional claim that advances `analysis_next_run_at` with `computeNextCheckAt`, then start with the `system` user as customer. A skip inserts a `growth_analyses` row with status `skipped` and reason `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`.
  - The credit check runs in the job's `start` step, because the cron must not call Autumn on Every App. No email is sent.
- [ ] T152 [US10] (D2) **BLOCKED by D-5.** Add get schedule, set schedule and mark viewed to `src/server/features/growth-analysis/services/GrowthAnalysisService.ts`. Implements FR-101, FR-102, FR-505 and R20. Depends on T151.
  - `capUsd` is required when the interval is not `off`. A schedule cannot be turned on while `DEFAULT_ANALYSIS_CAP_USD` is null. Record who enabled it.
- [ ] T153 [US10] (D2) **BLOCKED by D-5.** Add tests in `src/server/features/growth-analysis/services/scheduledGrowthAnalysis.test.ts`. Covers FR-102, FR-505 and SC-009. Depends on T152.
  - Two cron ticks start one run. A due run over the cap, without credits, or with an active run is skipped with its reason and not queued twice. The schedule is off by default.
- [ ] T154 [US10] (D2) **BLOCKED by D-5.** Add three server functions in `src/serverFunctions/growthAnalysis.ts` with schemas in `src/types/schemas/growthAnalysis.ts`. Implements FR-101 and FR-505. Depends on T152.
  - **`getAnalysisSchedule`** (GET). Input beyond `projectId`: none. Output: The schedule and its estimate. Errors: none extra. Cost: Free
  - **`setAnalysisSchedule`** (POST). Input beyond `projectId`: `interval, capUsd?`. Output: The schedule and its estimate. Errors: none extra. Cost: Recurring paid. Off by default.
    - `interval` is `off`, `weekly` or `monthly`. `capUsd` is required when the interval is not `off`. It records who enabled it.
    - **Open (D-5).** The schedule ships only after `DEFAULT_ANALYSIS_CAP_USD` is set from costs measured on 2 or 3 projects. While it is null, a schedule cannot be turned on. Once it is set, the scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. D-5 blocks D2.
  - **`markAnalysesViewed`** (POST). Input beyond `projectId`: none. Output: `{ ok }`. Errors: none extra. Cost: Free
    - Sets `viewed_at` for the project's scheduled runs and skips, which clears the dot on the Actions entry. No email is sent.
- [ ] T155 [US10] (D2) **BLOCKED by D-5.** Add the schedule form with the cost per run and the skipped runs with reasons to `src/client/features/growth-actions/AnalysisPanel.tsx`, and the dot on the Actions entry in `src/client/components/Sidebar.tsx`. Implements FR-101 and FR-505. Depends on T154.
  - The dot shows while a scheduled run or skip has `viewed_at` null and clears on opening. The confirmation names the recurring cost and the cap.
- [ ] T156 [US10] (D2) **BLOCKED by D-5.** Add `set_growth_analysis_schedule` in `src/server/mcp/tools/growth-analysis-tools.ts` and register it in `src/server/mcp/server.ts`. Implements FR-205, FR-206, SC-009 and R21. Depends on T152.
  - **`set_growth_analysis_schedule`**. Inputs beyond `projectId`: `interval, capUsd?, confirm?`. Output: a preview, or the saved schedule. Annotations: not read-only. Billing: recurring paid. Confirmation: `confirm: true`, plus the cap.
- [ ] T157 [US10] (D2) **BLOCKED by D-5.** Bump the patch version once in the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` files for `set_growth_analysis_schedule` (R22). Depends on T156.
- [ ] T158 [US10] (D2) **BLOCKED by D-5.** Run the US10 section of `specs/002-growth-agent-actions/quickstart.md` and the MCP-only journey with `verify-local-mcp`. Step 5 is [PAID: model] and is left to the user. Covers SC-009 and SC-012. Depends on T155, T153, T157.

**Checkpoint**: Stage 4 is complete.

---

## Phase 13: Polish & Cross-Cutting Concerns

**Purpose**: Records, public documentation of shipped behaviour, and checks over the whole set. Each task can run as soon as the stage it names has shipped.

- [x] T159 [P] (no PR) Write the design record `docs/maintainers/specs/0024-growth-actions-and-content-plan.md`: what each capability does, how it works at design level, and the alternatives that lost (research.md R1 to R23). No line numbers, migration mechanics, test plans, costs or internal infrastructure. Depends on T067 for stage 1; extend it per stage.
  - Done for the shipped parts. Add growth analysis, the AI Agent and the schedule to the record when they ship.
- [x] T160 [P] (no PR) Write the public page `web/content/docs/actions.md` for stage 1 (Review, Tasks, Issues, next steps, outreach), add it to `web/content/docs/meta.json`, and list the stage 1 tools in `web/content/docs/mcp-tools.md`. Load the `openseo-review-web-content` skill. Document only what has shipped. Depends on T067.
- [x] T161 (no PR) Document the growth analysis and the AI Agent after they shipped, in `web/content/docs/actions.md` and `web/content/docs/mcp-tools.md`, and replace the name SAM in `web/content/docs/reports.md`. Depends on T093, T160.
- [x] T162 (no PR) Document Topics, Plan and the calendar after they shipped, in `web/content/docs/content-studio.md` and `web/content/docs/mcp-tools.md`. Depends on T127.
- [ ] T163 (no PR) Announce fan-out queries in `web/content/docs/ai-visibility.md` and `web/content/docs/mcp-tools.md` only after one real tracked answer confirmed the field. Implements FR-406 and R17. Depends on T140.
  - The user confirms it from the stored rows of a tracking run they start anyway. No agent makes a call for it. Check which engines return `fan_out_queries`, and correct `AI_FAN_OUT_ENGINES` in a follow-up PR if needed.
- [ ] T164 (no PR) Document Impact after D1 shipped, and the schedule only after D2 shipped, in `web/content/docs/actions.md` and `web/content/docs/mcp-tools.md`. Depends on T148 and T160 for Impact, and on T158 for the schedule. The two parts may be separate PRs; tick it after the second.
  - The Impact part is done. The schedule part waits for D2.
- [x] T165 (no PR) Check moves and deletion over all 21 new tables: `src/server/features/every-app-transfer/EveryAppTransferReceiver.test.ts` moves a topic that was merged into a later topic, and deleting a project on `createTestDb` leaves no row in any new table. Check that `fkSafeOrder` in `scripts/migrate-d1-to-postgres.ts` finds no cycle. Implements FR-001, FR-207 and R23. Depends on T127, T140.
  - Done for the 18 new tables on main. The 3 analysis tables of stage 2 are not merged yet; `src/db/projectDeletion.test.ts` seeds every project table from the schema, so it covers them when they arrive. `fkSafeOrder` was run over both schemas and placed all 113 tables; the test also fails on a foreign-key cycle.
- [ ] T166 (no PR) Review every merged stage against `docs/maintainers/review-guidelines.md`: tenant scoping of each repository, SQLite and Postgres parity, `pgStep` and `withPgClient`, paid calls behind admission and cap, page fetches, safe links, stale takeover. Covers FR-001, FR-003 and SC-009. **Run once per stage**: stage 1 after T067, stage 2 after T093, stage 3 after T127 and T140, stage 4 after T148 and again after T158. Tick it after the last run. No stage waits for a later one.
  - Stages 1, 2, 3 and D1 reviewed; the D2 part of stage 4 is pending. Findings fixed: T360, and T420 to T423 from stage 2.
  - Change `docs/maintainers/review-guidelines.md` only for a recurring invariant, and with maintainer review.
- [ ] T167 (no PR) Run, once per stage, the free parts of that stage's sections of `specs/002-growth-agent-actions/quickstart.md` in `pnpm dev`, `pnpm dev:everyapp` and on Postgres (`docs/LOCAL_POSTGRES.md`). Covers FR-002, SC-008, SC-010 and SC-012. Runs after the same stage's run of T166; tick it after the last one.
  - Read the `everyapp` skill first. In Every App mode check the assignee list and that every paid job carries the organization. Sample missing values in each list and CSV: none shows 0.
  - Stage 2 done in `pnpm dev` on D1 and on a throwaway Postgres 16, free steps only; the D2 part of stage 4 is pending. `pnpm dev:everyapp` was not run for any stage, because the `everyapp` skill is not on this machine. Also on Postgres: the suites built on `createTestDb`, which cover the fan-out reads, the outreach draft and the content plan, and the two cited-page queries no test reaches (`listCitingAnswers`, `setClass`). Not run: the cron steps of US9, the tunnel steps of US2 and US3, the CSV exports, and step 1 of US5, which sends a request to OpenRouter.
- [ ] T168 (no PR) Run `pnpm ci:check` on `main` after each stage and fix knip, lint, format, type and test failures. Check that `plugins/openseo/.claude-plugin/plugin.json`, `plugins/openseo/.codex-plugin/plugin.json` and `plugins/openseo/.cursor-plugin/plugin.json` carry the same version. Runs after the same stage's run of T167; tick it after the last one.
  - Stages 1, 2, 3 and D1: `pnpm ci:check`, `pnpm test:ci` and a production `vite build` pass, and the three plugin versions are equal (1.0.49). The D2 part of stage 4 is pending.

### Paid runs: separate, last in this file, not for agents

- [ ] T169 (no PR) **PAID. Not to be run by an agent. No other task depends on it.** The user runs the live fan-out comparison with `scripts/fan-out-comparability.ts` and adds the results to `docs/maintainers/fan-out-comparability.md`. Implements FR-405 and R18 (D-4). Depends on T128, T129.
  - DROPPED 2026-12-03: the user decided not to run the comparison (T210). Do not run it. Fan-out queries are stored under the current request settings (F1), and collection settings stay unchanged (FR-405). The question may be revisited once real answers show how many queries are returned; any future run needs a new approval.
  - Needs from the user: the **date**, the **project** (brand, competitors, market) and **30 unbranded tracked prompts**. Prefer prompts where the brand is sometimes mentioned. The account key must cover the endpoint.
  - The spend of about $1.20 raw was approved (D-4), then dropped before any call. Planned: 302 calls, $1.208, with the 2-call paired probe first. **Hard limit: $1.25 raw.** A higher spend, a price above $0.004 per call or a second run needs a new approval.
  - Until it passes, the request settings stay as they are. If it passes, turning the setting on is a separate change with a marked date in the trend.
- [ ] T170 (no PR) **PAID. Not to be run by an agent. Run it right after B1 is merged; its number only keeps the file in order.** The user measures the cost of analysis model calls, and the measured bound is then set as `ANALYSIS_CALL_MAX_USD` in `src/shared/growth-analysis-cost.ts` in its own small PR. Implements FR-102, SC-009 and R8. Depends on T076, T077.
  - On a local copy, set the constant to 0.015 without committing it. Run one analysis with a key on 3 projects, each with at least 10 new proposals, so that at least 9 calls are logged. Each run shows its estimate first and is capped at $0.045 raw. If a call passes 0.015, the run stops; report it before raising the value.
  - The bound is the highest logged call cost × 1.5, rounded up to $0.001. Write the date, the model, the number of calls and the highest cost next to the constant.
  - Until this PR is merged, every released analysis runs without model text. It blocks no PR except D2. T149 still decides the default cap (D-5).

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)** has no dependencies. **Foundational (Phase 2)** needs Setup; T006, T011 and T012 depend on nothing.
- **US1 (Phase 3)** needs Phase 2 and holds the US9 base. **US2** needs US1. **US3** needs US2 (the next-step UI).
- **US4** needs US3 (A5: cited pages are a signal). **US5** needs B0 and US4.
- **US6** needs PR A2 only, so C1 can start while stage 1 finishes. **US7** needs US6 and US2 (A4).
- **US8**: F0 and F1 need nothing. F2 needs F1 and C2.
- **US9 (D1)** needs A2 and A3, not stage 2 or 3. **US10 (D2)** needs B2 and decision D-5.
- **Polish** tasks need the stage they name. T169 was dropped by the user on 2026-12-03 (T210) and blocks nothing. T170 needs B1 and the user. It opens model text in analyses and is needed by D2.

### PR graph

```text
A1 ─► A2 ─► A3 ─► A4 ─► A5 ─► B1 ─► B2 ─► B3
                                    B0 ─► B3      (B0 startable at once)
      A2 + A3 ─► D1
      A2 ─► C1 ─► C2
            C2 + A4 ─► C3
            C2 + F1 ─► F2                         (F1 startable at once)
                              B2 + D-5 ─► D2
F0 ─► live comparison: dropped (T169, T210)       (F0 startable at once)
```

B2 also needs A3, which B1 already implies. The small edit T113 ships with the later of B1 and C2, so C2 does not depend on B1. T024 (account deletion) ships with A1, although its line is under the PR A2 heading. It needs only T004.

### Story graph

```text
Setup ─► Foundational ─► US1 ─► US2 ─► US3 ─► US4 ─► US5 (also B0)
                          │      └───────────┐   └─► US10 (D-5)
                          ├─► US9 (D1)       ▼
                          └─► US6 ─────────► US7
                               └─► US8 (F2, also F1)
```

### Within each story

Schema and migration → Zod schemas → pure functions → repository → service and job handler → invariant tests → server functions → route and UI → MCP tools and plugin bump → quickstart section.

## Parallel Execution Examples

- **At once, in separate worktrees**: T001 (A1), T128 and T129 (F0), T130 (F1), T084 (B0).
- **Setup and Foundational**: T001 and T003; then T006, T011 and T012 next to T004.
- **US1**: T036, T037, T038 and T039 after T035.
- **US2**: T051 next to T049 and T052 after T048.
- **US3**: T056 next to T055; T065 and T066 after T064.
- **US4**: T069 next to T068; T080 and T081 after T079.
- **US5**: T089 next to T086 after T085. B0 runs at any time before.
- **US6**: T095 next to T094; T097 and T098 next to T096; T110 and T111 after T107.
- **US7**: T116 next to T115; T122 and T123 after T121.
- **US8**: T128 and T129 at once; T137 next to T138 once T136 is merged.
- **US9**: T145 and T146 after T144.
- **US10**: T155 and T156 after T154, once D-5 is decided.
- **Across stories**: after A5, the groups B, C and F run in separate worktrees (`speckit-tasks-agent-orchestrator` skill). Shared files (the schema barrels, `growthJobs.ts`, `GrowthJobWorkflow.ts`, `src/server/mcp/server.ts`, `items.ts`, `AccountDeletionRepository.ts`, the three `plugin.json` files) take append-only edits. Regenerate migrations and take the next free plugin patch on rebase.

## Implementation Strategy

### MVP first (stage 1 with US1)

1. Setup and Foundational (PR A1), then the rest of A1 with T024, then A2 with the US9 base, then A3.
2. **Stop and validate** US1 with T041, without a model key. Users have one queue over all their findings, and every completion already has a baseline.
3. US2 (A4) and US3 (A5) complete stage 1. Validate each with its own quickstart section and ship it.
4. Start F1 as early as possible beside stage 1, because fan-out history begins when it ships.

### Incremental delivery

- **Stage 2**: B0 at any time, then B1 → B2 → B3. B1 to B3 can ship before T170, with rule text only. The Think approval spike T085 decides the shape of B3.
- **Stage 3**: C1 → C2 → C3 and F2. C1 is usable over MCP only, and C2 adds the app.
- **Stage 4**: D1 can ship as soon as A3 is merged. D2 waits for D-5.
- Each PR passes the shared gates, its invariant tests, its quickstart section and `merge-ready`. A PR that adds MCP tools has exactly one patch bump.

## Open points

O-1 to O-11 were resolved on 2026-12-03 and are written into the tasks and the design documents. Still open: D-5 (default analysis cap, blocks D2). T085 decides whether the chat uses approval cards or the fallback.

## Notes

- Commit after each task or logical group, on the PR's branch. Stop at any checkpoint to validate the story.
- Treat every page, answer, statement and keyword as untrusted data.
- Avoid count-then-act admission, ORM chain mocks, exports made only for tests, relations stored in JSON, and any paid call without a confirmed estimate.
- If small friction in the repository costs you time, log it with the `papercuts` skill.

## Phase 14: Follow-ups

- [x] T200 [US1] (A2) Read every dismissed and open row in the "recommend" step of `src/server/features/schema-markup/services/schemaCheckJob.ts`. `SchemaMarkupRepository.listRecommendations` returns only the 200 newest rows, so in a large project an older dismissed recommendation can be raised again and T006 cannot resolve it.
- [x] T230 [US2] (A4) Keep a re-check in `src/server/features/growth-actions/services/actionRecheckJob.ts` from reporting a false "resolved", because `fetchReadinessPage` (`src/server/lib/readiness/fetchPage.ts`) sees less than the audit crawl. Implements FR-216 and R7. Do it together with T043.
  - It returns no response time and no `Link` header, which `slow-response`, `canonical-conflict` and `canonicalized-page` need. Return both from `fetchReadinessPage`, or leave these types to a new site audit.
  - `runPageReporters` stops early on a JavaScript shell, and the re-check never renders. Treat `javascriptShell` as unreadable, except for the issue type that reports the shell itself.
  - It follows redirects, while the audit records every hop as its own page. Decide what a page that now redirects means, and normalize `finalUrl` with `normalizeUrl` before comparing it with the canonical.
  - Decided in A4: `slow-response`, `rate-limited-page` and `blocked-page` need a new site audit, and so does every issue of an audit that rendered JavaScript. A page that now redirects to another page is unreadable, except for `server-error` and `broken-page`, where that is a valid fix. A JavaScript shell is unreadable, except for the type that reports it.
- [x] T210 [US8] (no PR) **User decision before T169.** Decide whether the ±5 point rule in `docs/maintainers/fan-out-comparability.md` fits the approved run size. In a simulation with no real difference between the arms, 30 prompts × 5 repeats almost always reads "not proven", above all with prompts where the brand is sometimes mentioned. Options: run it anyway and accept a likely "not proven", change the margin, or approve more answers. The method document must be updated before the first call. Also confirm the four rules it adds to R18 (missing answers, the stop after more than 6 of them, no signal, the variance correction). T169 should wait for this.
  - Decided 2026-12-03 by the user: a fourth option, drop the paid comparison. T169 is dropped and will not run. Fan-out queries keep being stored under the current request settings (F1), and collection settings stay unchanged (FR-405). The question may be revisited after real answers show how many queries are returned; any future run needs a new approval. The method document stays as it is.
- [x] T250 [US1] (A4) Speed up the first import on Postgres: `insertActions` in `src/server/features/growth-actions/repositories/GrowthActionRepository.ts` writes one event and one source per statement, and each is a round trip. 1,004 new findings took 6 s on a local Postgres, and a remote one is slower. Later syncs take about 0.4 s. Insert the events and sources of a batch in one statement each.
  - Done: events take one statement per batch. Sources take one per 9 rows, because D1 allows 100 bound parameters. On a local Postgres the first import of 1,004 new findings went from about 5 s and 3,010 statements to about 3 s and 1,139 statements. The action inserts (2 rows per statement, the same D1 limit) are most of the rest (T270).
- [ ] T260 [US6] (C2) Set the model bound of a topic build from a measured call in `src/server/features/content-plan/services/topicModelGrouping.ts`. `GROUPING_CALL_MAX_USD` is $0.145, the hard limit that the prompt bytes, the output tokens and OpenRouter's `max_price` enforce, so the estimate shown for a build with a key is far above the likely cost. [PAID: one real build with a model key, run by the user] Compare `actual_cost_usd` with the estimate, then lower `MAX_PRICE` or `MAX_OUTPUT_TOKENS` if the model still answers within them.
- [ ] T280 [US9] (no PR) Page the rows of `getGrowthImpact` or load fewer, in `src/server/features/growth-actions/services/ImpactService.ts`, if a project reaches thousands of completed actions with many pages. The app loads every measurement of the project at once, like the other lists.
- [x] T290 [US6] (C2) Write Search Console values, keywords and groupings in batches of at most 100 statements in `src/server/features/content-plan/repositories/topicWrites.ts` and `topicSearchWrites.ts`, because a whole D1 batch call must end within 30 seconds. Also insert 8 topics per statement instead of 10: 12 bound values per row went over D1's 100 parameters, so a build with 10 or more new topics failed on D1.
- [x] T291 [US6] (no PR) Enforce D1's 100 bound parameters per statement in `createTestDb` (`src/db/testDb.ts`). The in-memory SQLite accepts far more, which hid the topic insert fixed in T290. Seeds in existing tests that insert many rows at once need chunks first.
  - Done: the Drizzle logger of `createTestDb` throws on a statement with more than 100 parameters. Two test seeds were split. No production statement was over the limit. Raw `client.execute` calls and tests that create their own client are not checked.
- [ ] T270 [US1] (no PR) Insert more actions per statement on Postgres in `src/server/features/growth-actions/repositories/growthActionInserts.ts`. D1's limit of 100 bound parameters allows 2 rows, so 1,004 new actions take 502 statements on Postgres too. Only worth it if a first import on a remote Postgres is slow for a real user.
- [ ] T320 [US3] (no PR) **User step.** Run step 6 of the US3 section of `specs/002-growth-agent-actions/quickstart.md` with a model key, and compare the billed cost with the estimate of `src/server/features/growth-actions/services/outreachDraft.ts`. [PAID: one model call, at most $0.0625]
- [x] T330 [US7] (no PR) Let an agent write a topic's article over MCP. `nextStep` of a content action names `generate_article` (`src/server/mcp/tools/content-write-tools.ts`), which creates an article that the action does not own and that has no topic brief. Publishing it does not complete the action or the plan item. Start from `startActionContent` in `src/server/features/growth-actions/services/actionSteps.ts` instead, for example with an `actionId` input.
  - Done: `generate_article` and `optimize_content` take an `actionId` and write the article the action owns, with its topic brief.
- [x] T360 [US6] (no PR) Keep the keywords of a topic that the user accepts, pins, renames or rejects while a build groups: `saveGrouping` in `src/server/features/content-plan/repositories/topicWrites.ts` could move them to another topic or set them aside. Found in T166.
- [x] T370 [US2] (no PR) Free a re-check whose workflow hangs. `settleRecheck` in `src/server/features/growth-actions/services/actionRecheckJob.ts` waited 12 hours for an instance that reports "running", which a frozen step on the Docker edition does for good. Found in the review of PR #102.
  - Done: a re-check is stopped after 1 hour, and the next read or re-check frees the action.
- [x] T371 [US2] (no PR) Keep an open action sheet from syncing all actions every 3 seconds while a re-check runs: `getAction` in `src/server/features/growth-actions/services/GrowthActionService.ts`. Found in the review of PR #102.
  - Done: `getAction` skips the sync while the re-check is live. The read that finds it finished still syncs.
- [ ] T372 [US2] (no PR) Keep a schema re-check from starting twice when `replaceRecheckId` fails after `SchemaMarkupService.startCheck` in `src/server/features/growth-actions/services/actionSteps.ts`. Found in the review of PR #102.
  - Not fixed: it needs one database write to fail between two that succeed, and costs at most one extra page check. If it is ever needed, pass the claimed `recheckId` to `startCheck` as the check id and delete `replaceRecheckId`.
- [ ] T373 [US9] (no PR) Limit the workflow starts of `startDueImpactCaptures` in `src/server/features/growth-actions/services/impactCapture.ts` (at most 500 per daily run). Found in the review of PR #102.
  - Not fixed: starts are sequential, below the limit of 100 new instances per second, and hosted runs on Postgres. D1's limit per invocation (1,000 queries on Workers Paid, 50 on Free) is reached at roughly 500 or 24 due projects of one self-hosted install. The run then stops at the first refusal, and the projects that were not started stay due for the next day, which is what a lower cap would do.
- [x] T374 (no PR) Remap the older user columns in an Every App move: `content_items.author_id` and the `created_by` of `content_versions`, `knowledge_documents`, `readiness_audits` and `brand_analysis_runs` in `src/server/features/every-app-transfer/EveryAppTransferReceiver.ts`. Moved articles lost their author. Found in the review of PR #102.
  - Done: a list of these five columns, because other `created_by` columns hold a client label or `user`/`sam`/`mcp`. Installs that already moved are not repaired.
- [ ] T375 [US9] (no PR) Measure whether "growth actions sync" uses up D1's query limit of one invocation before "impact capture" runs in `src/server/maintenance/dailyMaintenance.ts`. One sync is an estimated 22 queries or more per project, so on Workers Free (50 queries) a few projects could be enough. If so, run the impact capture first. Estimated from the code in T373, not observed.
- [x] T380 [US4] (no PR) Bill a model call whose cost OpenRouter does not report on hosted. AI SDK 6 swallows what `onStepFinish` throws, so `src/server/features/content-plan/services/topicModelGrouping.ts` and `src/server/features/growth-actions/services/outreachDraft.ts` neither stopped nor billed, and `src/server/features/growth-analysis/services/analysisText.ts` stopped without billing. Found in B1.
  - Done: all three bill the upper bound of the call, which the confirmed estimate already contains, and a run counts it against its cap. Self-hosted is unchanged.
- [x] T381 (no PR) Close the same gap in the other model callers on hosted: `articleGenerationJob.ts`, `ContentService.ts`, `brandAnalysisJob.ts`, `knowledgeIngestJob.ts`, `promptClassificationJob.ts`, `aiPromptSuggestions.ts`, `aiPromptResearch.ts`, `aiMentionAssessment.ts` and `websiteResearch.ts` lose the bill when the cost is missing, and `src/server/features/sam/SamChatAgent.ts` counts it as 0. None of them passes a price ceiling to `buildChatAgentModel`, so each first needs a bound to bill. `websiteResearch.ts` has several steps and needs a bound per step.
  - Done: `requireOpenRouterCostUsd` in `src/server/lib/chatAgent.ts` derives the bound from the step for every caller without its own: the reported tokens, or else the size of the sent request and its output cap, at the 2.5 / 10 USD per 1M ceiling. No request changes, and no caller sends a new price ceiling.
- [x] T382 (no PR) Decide what hosted bills when `generateText` fails before `onStepFinish`, for example on the 90 s timeout. OpenRouter may charge for such a call, and nothing is billed. Billing the bound on every error would charge users for refused calls (401, 429, 5xx), so a fix must tell the two apart.
  - Done: OpenRouter bills an aborted `generateText` call, but not a refused or failed one without output. Only Stop in SAM is usable for free answers, because the text was already streamed. A stopped SAM step now bills the exact cost, read afterwards from OpenRouter's generation endpoint. A timed-out `generateText` call stays unbilled: the user gets nothing, cannot choose the moment, and the bound would be far above the real cost.
- [x] T390 [US5] (no PR) Replace "SAM" with "AI Agent" on line 18 of the shipped skills `.agents/skills/ai-prompt-research/SKILL.md` and `.agents/skills/ai-visibility-audit/SKILL.md`, then run `pnpm sync-plugin-skills`. T092 did not list them, and they need maintainer review. The chat already tells the model that these skills mean it.
- [x] T400 (no PR) [PAID: one short SAM turn] Confirm on hosted that OpenRouter's `/generation` endpoint returns the final `total_cost` of a stopped SAM step within the four attempts of `fetchGenerationCostUsd` in `src/server/lib/openrouter.ts`, with the normal API key. The docs do not say so for cancelled generations. A failed lookup logs "OpenRouter generation cost lookup failed" and bills nothing.
  - Done 2026-12-03 on the self-hosted install with the default model: a reply stopped mid-answer is listed in OpenRouter's activity with its cost ($0.0104), and the Worker logs showed no "generation cost lookup failed" in the window searched. Credit billing itself is off on self-hosted installs, so only the cost lookup was checked.
- [x] T401 (no PR) Check that the hosted `OPENROUTER_MODEL` and MiniMax M3 cost at most 2.5 / 10 USD per 1M tokens, the `CEILING_PRICE` in `src/server/lib/chatAgent.ts`. The bound of T381 is too low for a dearer model.
  - Done 2026-12-03 from OpenRouter's public price list: `openai/gpt-5.6-luna` costs 0.1 to 0.4 / 0.6 to 2.4 USD per 1M tokens across its providers, and `minimax/minimax-m3` 0.224 to 0.45 / 0.88 to 1.8. Both are below the ceiling. The self-hosted install sets no `OPENROUTER_MODEL`, so it uses the default. Check again if `OPENROUTER_MODEL` names another model.
- [x] T410 (no PR) Replace "SAM chats" with "AI Agent chats" in `web/content/docs/self-hosting/index.md`, after checking what the move to Every App copies, and add the AI Agent to "What uses credits" and the growth analysis to "Uses no credits" in `web/content/docs/billing.md`. T161 did not list these files.
- [x] T420 [US5] (no PR) Check the input of a chat tool again when it runs, in `src/server/features/sam/samMcpToolAdapter.ts`. The AI SDK runs an approved call from the stored transcript without checking its input, and a signed-in user can send a forged transcript. An `update_action` call with a `projectId` in its patch moved an action into another organization's project. Found in T166.
- [x] T421 [US5] (no PR) Ask before the chat dismisses a schema recommendation, in `src/types/schemas/samApprovals.ts` and `src/server/features/sam/samToolApprovals.ts`, because it also dismisses the action. Found in T166.
- [x] T422 [US4] (no PR) Withdraw a click drop or visibility drop once the page or prompt recovers, in `src/server/features/growth-analysis/services/searchCandidates.ts` and `aiCandidates.ts`. With five pages losing a click, or ten prompts moving, the proposal stayed for good. Found in T166.
- [x] T423 [US4] (no PR) Free a growth analysis that still reports "running" after 1 hour, in `src/server/features/growth-analysis/services/GrowthAnalysisService.ts`. It blocked every start for 12 hours. Found in T166.
- [x] T424 [US4] (no PR) Keep a readiness proposal when 500 newer results push its page out of the read, in `src/server/features/readiness/repositories/ReadinessRepository.ts`. `listLatestCheckedResults` limits the rows before it removes repeated pages, so a cut read looks complete. Needs about 20 later audits of 25 other pages, so it was only flagged. Found in T166.
  - Done: `listLatestCheckedResults` removes repeated pages before it limits the rows, so a cut read no longer looks complete.
- [x] T450 [US4] (no PR) Decide whether a drop or bot-error signal can be proven solved (compare today with the window before the drop was reported), in `src/server/features/growth-analysis/services/searchCandidates.ts`, `aiCandidates.ts` and `rankCandidates.ts`. Until then FR-107's return after a solved problem does not apply to them.
  - Done: the first report of a drop stores the level of the window before it as an evidence row, and a full read back at that level resolves the signal (tolerance: half of each drop threshold). Bot errors resolve after 3 clean bot visits to every page in 28 days. Rules in research.md R8 and record 0024.
- [x] T451 [US2] (no PR) Store the final URL of a schema check page in `src/server/features/schema-markup/services/schemaCheckJob.ts`, because a re-check counts a page that redirects to another page with valid markup as passing.
  - Done: a page that redirects to another page keeps that as `error`, and neither a page recommendation nor a re-check is judged on it. No migration.
- [x] T452 [US5] (no PR) Fill `engines` on imported Content evidence in `src/server/features/growth-actions/services/contentFindings.ts`, per FR-116.
  - Done: imported visibility evidence names the engines of the answers it counts, and an unknown sample is null.

## Phase 15: Convergence

Where a task names two ways out, take the one that follows spec.md. "Record" means writing the accepted exception into the named document. Findings came from reading the code; confirm each before fixing it, and tick it with a note if it does not hold.

- [x] T425 Mark a vanished analysis signal as resolved after a full read, also for dismissed, done and measured actions, so that a kept action completes and a returning problem brings the action back, in `src/server/features/growth-analysis/services/proposeActions.ts` (`sourceVerdicts`); keep "withdrawn" when the source failed or was only partly read, and correct record 0024, per FR-107, FR-212, US4/AC7 (contradicts)
  - Done: solved needs a measured healthy target, drops and bot errors stay withdrawn, see T450.
- [x] T426 Complete a kept Content action when its linked content item is published or tracked, whatever its sources are, in `src/server/features/growth-actions/services/planAction.ts` and `importFindings.ts`, per FR-211, FR-212 (partial)
  - Done: a kept Content action completes when its linked article is published, whatever its sources are.
- [x] T427 Offer the existing readiness or schema check as the re-check of Technical and Schema actions that have only analysis signals, and name the right check in the hint, in `src/server/features/growth-actions/services/nextStep.ts` and `actionSteps.ts`; a check that uses credits keeps its confirmation, per FR-216, US2/AC3 (contradicts)
  - Done: readiness and schema re-checks as built; no re-check for `crawl`, bot errors, more than 50 pages, a cut-off readiness list or several schema pages.
- [x] T428 Use the GA4 rates for ranking drops in `src/server/features/growth-analysis/services/rankCandidates.ts`, and keep known factors over empty ones in `mergeByKey` of `src/server/features/growth-actions/services/importFindings.ts`, per FR-110, FR-111 (partial)
  - Done: ranking drops use the GA4 rates, and `mergeByKey` keeps known factors over empty ones.
- [x] T429 Fill `engines` for evidence from tracked answers, and give sample size, engines and period in the message that opens an analysis conversation, in `src/server/features/growth-analysis/services/aiCandidates.ts` and `analysisConversation.ts`, per FR-116, US5/AC6 (partial)
  - Done: tracked-answer evidence has `engines`, and the opening message gives sample, engines and period; imported Content evidence is T452.
- [x] T430 Map redirects and canonicals with the shared resolver before building the key of a user-created action and of a content topic, in `src/server/features/growth-actions/services/editActions.ts` and `src/server/features/content-plan/services/topicSearchData.ts`, per FR-204, SC-007 (partial)
  - Done: user-created actions are keyed after redirects and canonicals, and so are content topics.
- [x] T431 Return the schema type of a signal-only Schema action in `nextStep.details.schemaType`, in `src/server/features/growth-actions/services/nextStep.ts`, per FR-215, US2/AC4 (partial)
- [x] T432 Add CSV export of all filtered proposals and a sort control to `src/client/features/growth-actions/ReviewList.tsx`, with the FR-221 order as default, per FR-004 (partial)
- [x] T433 Give branded prompts their own reason instead of "n=0" and "fewer than 3 answers" in the baseline and Impact, in `src/server/features/growth-actions/services/impactCapture.ts`, per FR-005, FR-220 (partial)
  - Done: branded prompts get the reason `branded_prompt` in the baseline and Impact.
- [x] T434 Take the language of article drafts from the project when there is no AI tracker, in `src/server/features/content/services/articleGenerationJob.ts` and `ContentService.ts`, per US7/AC4 and the market language edge case (contradicts)
- [x] T435 Show the missing model key as visible text with a link, and keep "Open article" enabled, in `src/client/features/content/plan/WriteButton.tsx`, per FR-002 (partial)
- [x] T436 Show an answer's fan-out queries, "not collected" or "this engine does not provide queries" in the answer view and the MCP answer read, per FR-401, FR-402, US8/AC2 (partial)
- [x] T437 Offer the newest finished analysis when the AI Agent is opened from the navigation, without a model call, reusing `startAnalysisConversation`, in `src/client/features/sam/SamChat.tsx`, per FR-115, US5/AC2 (partial)
- [x] T438 Link the action of a topic that was merged into the accepted one, when there is exactly one, instead of creating a second, in `src/server/features/content-plan/services/ContentPlanService.ts`, per FR-305 (partial)
- [x] T439 Free a frozen topic build sooner than after 12 hours, with a limit longer than the longest real build, in `src/server/features/content-plan/services/ContentTopicService.ts`, per US6 and T423 (partial)
- [x] T440 Page the set-aside keywords and match topics without an intent on `unknown`, in `src/server/mcp/tools/content-plan-tools.ts` and `src/server/features/content-plan/services/topicViews.ts`, per FR-308, FR-311 (partial)
- [x] T441 Show credits instead of provider USD for the actual cost and cap on hosted, in `src/client/features/growth-actions/AnalysisPanel.tsx`, `AnalysisHistoryTable.tsx` and `src/client/features/content/plan/TopicsTab.tsx`, per plan: R8 (partial)
- [x] T442 Date the Indexing input with the newest `indexCheckedAt`, in `src/server/features/growth-analysis/services/analysisCandidates.ts`, per FR-007 (partial)
  - Done: the Indexing input is dated with the newest `indexCheckedAt`.
- [x] T443 Cap or page the history that `get_growth_analysis` returns, in `src/server/mcp/tools/growth-analysis-tools.ts`, per contracts/mcp-tools.md (partial)
  - Done: `get_growth_analysis` pages its history with `limit` (default 20) and `cursor`.
- [x] T444 List finished actions without a target in Impact as "not enough data: no linked prompt, page or keyword", in `src/server/features/growth-actions/repositories/ImpactComparisonRepository.ts` and `ImpactRepository.ts`, per FR-501, FR-503 (partial)
  - Done: finished actions without a target are listed in Impact as not enough data, with the derived reason `no_target`.
- [x] T445 Store a few citing answers as `answer` evidence of an Outreach proposal, in `src/server/features/growth-actions/services/citedPageFindings.ts`, per US3/AC2, FR-207 (partial)
  - Done: an Outreach proposal stores up to three citing answers, the newest per prompt and engine.
- [x] T446 Let a user add targets to an action that has none, in the edit form, server function and `update_action`, per FR-203, FR-215 (partial)
- [x] T447 Tell "no model key" apart from "no price bound for a custom endpoint" in `src/client/features/growth-actions/OutreachPanel.tsx`, per FR-002, US3/AC4 (partial)
- [x] T448 Limit an event note to 500 characters in `src/types/schemas/growthActions.ts`, per data-model.md `growth_action_events.note` (contradicts)
  - Done: an event note is limited to 500 characters.
- [x] T449 Record three accepted behaviours in research.md and record 0024: brief headings stay English with content in the market language, a build never regroups model-placed keywords (R15), and the outreach template exists in Polish and English only, per FR-311, US7/AC4, plan: R15 (contradicts)

## Phase 16: Convergence

Findings of the second pass, over #114 to #116. Confirm each before fixing it.

- [x] T453 CRITICAL Give the two `id` columns of the `ranked` subquery distinct SQL aliases in `listLatestCheckedResults` of `src/server/features/readiness/repositories/ReadinessRepository.ts`: Postgres rejects the ambiguous name, which breaks the AI readiness page, the readiness source of an analysis and the re-check there. Check every other drizzle subquery in `src` for duplicate column names, and run the query on Postgres, per review-guidelines: SQLite and Postgres parity, FR-110, FR-216 (contradicts)
  - Done: the subquery selects one `id`, because the audit id is already on the joined result. The old query failed on Postgres 17 ("column reference id is ambiguous") and the new one passes. No other subquery in `src` repeats a column name, and the queries #114 to #116 added or changed run on Postgres.
- [x] T454 Let the import override an open analysis signal only when both report the same problem, so that a resolved recommendation does not complete an Optimize action with an open drop, in `src/server/features/growth-actions/services/planAction.ts` and `src/server/features/growth-analysis/services/proposeActions.ts` (`isCovered`); correct record 0024 and research.md, per FR-212, FR-110 (contradicts)
  - Done: only on Optimize can one key hold different problems, so there a solved recommendation no longer completes the action, and the analysis adds its signals to an action the import covers. A person's closure at the source still decides.
- [x] T455 Leave `problemResolvedAt` empty when publishing completes a Content action without sources, so that a later first signal does not return it as "reappeared", in `src/server/features/growth-actions/services/planAction.ts`, per FR-107, FR-212 (contradicts)
  - Done: `problemResolvedAt` is only set when the sources are resolved.
- [x] T456 Keep targets a person added when a later finding brings its own, in `src/server/features/growth-actions/services/actionDetails.ts` and `syncActions.ts`, per FR-203 (contradicts)
  - Done: new column `growth_action_targets.added_by_user`. Without it a refresh could not tell a person's target from an outdated one. Targets added before the migration are not marked.
- [x] T457 Show the stored outcome of a failed re-check also when no new re-check is offered, in `src/client/features/growth-actions/ActionNextStep.tsx`, per FR-216, US2/AC3 (partial)
  - Done: the stored outcome shows once below every next step, and on its own when there is none.
- [x] T458 Fill sample size, engines and period on brand statement evidence, in `src/server/features/growth-actions/services/brandStatementFindings.ts`, together with T452, per FR-116, US5/AC6 (partial)
  - Done: the sample is the number of answers that contain a statement of the group, and the period is the window the brand analysis read.
- [x] T459 Compare with the latest move to published, not the first, when publishing completes an action, in `src/server/features/growth-actions/services/planAction.ts` and `src/server/features/content/services/ContentService.ts`, per FR-212 (partial)
  - Done: the move to published passes its own time to the sync, so `publishedAt` keeps the first one. No migration. If that one sync fails, the republication completes nothing later.
- [x] T460 NEEDS THE USER: accept in spec.md, or change, four behaviours that differ from it: no re-check for `crawl`, bot errors, more than 50 pages, several schema pages and person-created actions (FR-216); English brief headings and an outreach template in Polish and English only (market language edge case); the AI Agent offers an analysis only while no chat is newer (FR-115), per FR-115, FR-216, US7/AC4 (contradicts)
  - Done: the user accepted the differences on 2026-12-03. They are exceptions in spec.md; no behaviour changed.
