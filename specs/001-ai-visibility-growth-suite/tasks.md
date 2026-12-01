---
description: "Task list for the AI Visibility Growth Suite"
---

# Tasks: AI Visibility Growth Suite

**Input**: Design documents from `specs/001-ai-visibility-growth-suite/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (server-functions.md, mcp-tools.md, bot-hits-ingest.md), quickstart.md

**Tests**: The spec does not ask for TDD. AGENTS.md requires tests only for core invariants and hard-to-spot edge cases, so each story includes a small number of invariant tests, written through public entry points on `createTestDb` (`src/db/testDb.ts`). There are no ORM chain mocks and no exports made only for tests. Load the `test-audit` skill before writing any test.

**Organization**: Tasks are grouped by user story. Phases follow the delivery order in plan.md (US1 → US2 → US4 → US3 → US6 → US5 → US7 → US8 → US9). That order respects the spec's priority tiers and the dependencies between stories. Each story phase is one PR.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: The user story the task belongs to (US1–US9)

## Rules that apply to every task

These rules come from plan.md and the review guidelines:

- Every new table is declared in **both** `src/db/<file>.schema.ts` (SQLite) and `src/db/pg/<file>.schema.ts` (Postgres). It is registered in `src/db/schema.ts` (both the `AppSchema` type and the `runtimeSchema` spread), `src/db/d1/schema.ts` and `src/db/pg/schema.ts`. Then `pnpm db:generate` produces one migration in `drizzle/sqlite/` and one in `drizzle/pg/`. Migrations are additive only; no table rebuilds.
- IDs come from `crypto.randomUUID()`. Timestamps are ISO text stamped in code with `new Date().toISOString()`.
- Every repository query filters on `project_id` (knowledge queries filter on `organization_id`). Multi-statement writes use `runBatch` from `src/db/runBatch.ts`, built from `tx`.
- Server functions use `createServerFn` → `.middleware(requireProjectContext)` (from `src/serverFunctions/middleware.ts`) → a Zod validator that includes `projectId` → a service call. Reads are GET and mutations are POST.
- Paid LLM work uses `requireOpenRouterAccess` + `buildChatAgentModel` (`src/server/lib/openrouter.ts`) and `generateText` with `Output.object(zod)`, wrapped in `withResearchAdmission` and billed per step through `billResearchSpend` + `requireOpenRouterCostUsd`. `src/server/features/ai-visibility/services/aiPromptSuggestions.ts` is the reference implementation.
- Every user-supplied URL is fetched through `normalizeAndValidateStartUrl`, `isCrawlableUrl` (`src/server/lib/audit/url-policy.ts`) and `publicFetch` (`src/server/lib/public-fetch.ts`), with redirects revalidated by hand.
- Every MCP tool follows `src/server/mcp/tools/submit-indexnow-urls.ts` and is registered in `registerOpenSeoTools` (`src/server/mcp/server.ts`). Every PR that adds tools bumps all three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` by one patch relative to `origin/main`.
- UI goes in `src/client/features/<feature>/` and uses `DataTable`, `ExportMenu`, `EmptyState`, `QueryState`, `PageHeader`, `GateCard` and `ui/chart.tsx`. Base UI components are composed with `render`, not `asChild`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the shared constants and vocabulary that several stories import.

- [x] T001 [P] Add new `CreditFeature` keys `ai_mention_assessment`, `ai_prompt_classification`, `brand_analysis`, `content_generation`, `knowledge_ingest` and their labels in `CREDIT_FEATURE_LABELS` in `src/shared/billing-credit-features.ts`. Check whether each key also belongs in `USAGE_FEATURE_IDS` in `src/server/billing/usage.ts`.
- [x] T002 [P] Add error code `ALLOWANCE_EXHAUSTED` in `src/shared/error-codes.ts`, carrying `{ limit, used, resetsAt }` in its details, and map it to user copy wherever other `AppError` codes are mapped on the client (follow `INSUFFICIENT_CREDITS`).
- [x] T003 [P] Create `src/shared/growth-limits.ts` with per-plan maps for the allowances `readiness_url`, `brand_analysis`, `article` and `schema_site_page`, plus the stock limit `knowledge_chars` (total characters across live documents per organization) and `wizard_chars` (the character budget for the article wizard's knowledge selection), keyed by the plan ids in `src/shared/billing.ts`, plus a `limitFor(allowance, planId | null)` function that returns `Infinity` when `!isHostedServerAuthMode()`. Follow `KEYWORDS_PER_CONFIG_BY_PLAN` in `src/shared/rank-tracking.ts`.
- [x] T004 [P] Create the bot catalog in `src/shared/ai-bots.ts`. Each entry is `{ id, name, operator, category: 'ai_assistant'|'ai_agent'|'ai_search_crawler'|'seo_crawler', uaPattern: RegExp, verification: { kind: 'ip_ranges', url } | { kind: 'rdns', suffixes } | { kind: 'web_bot_auth' } | { kind: 'none' } }`. Cover at least GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, Claude-SearchBot, PerplexityBot, Perplexity-User, Google-Extended, Googlebot, Bingbot, Applebot, Applebot-Extended, Meta-ExternalAgent, Bytespider, CCBot, DuckAssistBot, AhrefsBot, SemrushBot and YandexBot. Also export `AI_REFERRER_HOSTS` (chatgpt.com, chat.openai.com, perplexity.ai, gemini.google.com, copilot.microsoft.com, claude.ai, …), `AI_CRAWL_CHECK_BOTS = ['GPTBot','OAI-SearchBot','ClaudeBot','PerplexityBot']` and `matchBot(userAgent)`.
- [x] T005 [P] Create `src/shared/ai-engine-weights.ts`: a dated, sourced market-share weight per engine (`chatgpt`, `gemini`, `google_ai_overview`, `google_ai_mode`, `claude`, `perplexity`) plus `ENGINE_WEIGHTS_SOURCE` and `ENGINE_WEIGHTS_AS_OF` for the UI tooltip.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared infrastructure that US2–US8 depend on. US1 does **not** depend on this phase and may start right after Phase 1.

**⚠️ CRITICAL**: US2, US3, US4, US5, US6, US7 and US8 cannot start until this phase is complete.

- [x] T006 Create the `usage_allowance_claims` table in `src/db/growth-allowances.schema.ts` and `src/db/pg/growth-allowances.schema.ts`. Columns: `id` text PK, `organization_id` FK → organizations (cascade), `allowance` text enum `readiness_url | brand_analysis | article | schema_site_page`, `period` text "`YYYY-MM` (UTC billing month)", `slot` integer "1..limit", `subject_id` text, `created_at` text. Add a unique index on `(organization_id, allowance, period, slot)`. Register the table in the three barrels and generate both migrations.
- [x] T007 Implement `claimAllowance({ organizationId, allowance, units, subjectIds })` and `releaseAllowance({ organizationId, allowance, subjectId })` in `src/server/billing/allowances.ts`.
  - Read the used count, insert `units` rows with the next slot numbers (each ≤ `limitFor(...)`) in one `runBatch`, and treat a unique violation or slot > limit as `AppError('ALLOWANCE_EXHAUSTED', { limit, used, resetsAt })`.
  - Retry once on a conflict.
  - Write no rows off hosted.
  - Also export `getAllowanceUsage(organizationId, allowance)`, returning `{ used, limit, resetsAt }`.
- [x] T008 Add one invariant test in `src/server/billing/allowances.test.ts`: two concurrent `claimAllowance` calls at limit − 1 admit exactly one, and `releaseAllowance` frees that slot for reuse. Use the in-memory test DB.
- [x] T009 Create `src/server/workflows/GrowthJobWorkflow.ts`, a `WorkflowEntrypoint` whose params are a discriminated union `{ kind: 'readinessAudit'|'schemaCheck'|'promptClassification'|'brandAnalysis'|'articleGeneration'|'knowledgeIngest', projectId, organizationId, subjectId, customer: BillingCustomerContext }`.
  - Every step goes through `pgStep` (`src/server/workflows/pgStep.ts`).
  - Paid steps use `retries.limit: 0`.
  - Each kind dispatches to a handler that later story tasks register in a `switch`. Start with a handler that throws for each kind.
- [x] T010 Wire `GrowthJobWorkflow` into the deployment config:
  - `wrangler.jsonc` `workflows[]` (binding `GROWTH_JOB_WORKFLOW`)
  - `wrangler.standalone.json` `workflows`
  - `everyapp.config.ts` `resources.workflows`
  - the export from `src/server.ts` and `src/standalone-server.ts`
  - the binding type in `src/env.d.ts`

  Then run `pnpm cf-typegen` to refresh `src/worker-configuration.d.ts`.
- [x] T011 Add `startGrowthJob(env, params)` in `src/server/workflows/GrowthJobWorkflow.ts` (or next to it), using `startWorkflow` from `src/server/lib/startWorkflow.ts` with `id = subjectId`. Callers insert their status row before starting the job.
- [x] T012 Add a time-gated daily maintenance hook to the 5-minute cron branch of `scheduled()` in `src/server.ts`, wrapped in `withPgClient`. It runs at most once per UTC day; use a KV marker or the `data_refresh_claims` pattern. Later stories register their purge and sync jobs there.
- [x] T013 Extend `analyzeHtml` in `src/server/lib/audit/page-analyzer.ts` and the `PageAnalysis` type in `src/server/lib/audit/types.ts` to also return `jsonLdScripts: string[]`, the raw text of `<script type="application/ld+json">` bodies, capped at "20 scripts and 64 KB each". Keep `hasStructuredData` unchanged.
- [x] T014 Add a new nav group "Build visibility" and placeholder entries in `getProjectNavGroups()` in `src/client/navigation/items.ts`. Entries are added as each story's route lands. Readiness, Schema and Traffic go under "My Site"; Prompt Intelligence, Brand analysis and Ads under "AI Visibility"; Content and Knowledge under "Build visibility".

**Checkpoint**: Foundation ready. Story phases can begin.

---

## Phase 3: User Story 1 - Richer visibility metrics (Priority: P1) 🎯 MVP

**Goal**: Show visibility, reach index, average position, citation rate, sentiment split and biggest movers overall, per engine, per topic and per prompt. Filter answers by brand and sentiment, and count sources per period.

**Independent Test**: With a tracker that has at least 2 completed runs, the overview figures match a hand count over stored answers. The movers panel enforces at least 7 days per period. The answers filter brand=own + sentiment=negative and the source period counts work (quickstart.md § US1).

### Implementation for User Story 1

- [x] T015 [P] [US1] Add the `ai_match_assessments` table to `src/db/ai-visibility.schema.ts` and `src/db/pg/ai-visibility.schema.ts`. Columns:
  - `match_id` text PK FK → ai_matches (cascade)
  - `sentiment` enum `positive | neutral | negative`
  - `citation_quality` enum `primary | supporting | passing | none`
  - `model` text
  - `assessed_at` text

  "A missing row means 'not assessed'". Generate both migrations.
- [x] T016 [P] [US1] Add Zod schemas `aiMetricsInputSchema` (`projectId, from, to, engines?, topic?`), `aiMoversInputSchema`, and the answers/sources filter extensions (`from, to, brand?: 'own'|domain|'any', sentiment?`, `period: '7d'|'14d'|'1m'|'3m'|'6m'|'1y'|'all'`) in `src/types/schemas/ai-visibility.ts`.
- [x] T017 [US1] Implement the mention assessment in `src/server/features/ai-visibility/services/aiMentionAssessment.ts`:
  - `assessRunMentions(runId, customer)` loads the run's completed observations that have tracked-brand matches.
  - It batches several observations per structured `generateText` call. The output schema is per match `{ matchId, sentiment, citationQuality }`, the answer text is passed as untrusted data, and the call is billed under credit feature `ai_mention_assessment`.
  - It inserts rows with `executeInBatches`. Failures leave the rows missing.
- [x] T018 [US1] Add a final paid step `assess-mentions` (`retries.limit: 0`) to `src/server/workflows/AiVisibilityWorkflow.ts` after answers are saved. It calls `assessRunMentions`, is skipped when OpenRouter access is absent, and never fails the run.
- [x] T019 [US1] Add the assessment cost to the tracker cost estimate in `src/server/features/ai-visibility/services/aiVisibilityCost.ts`, so the cost review shows it.
- [x] T020 [US1] Implement `src/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository.ts`. It runs a window query over completed `ai_observations` ⋈ `ai_runs`. Filter the window on `ai_runs.project_id` and `ai_runs.created_at` in `[from,to]` so the query uses the existing `ai_runs_project_created_idx`; never filter on `ai_observations.collected_at`, which has no index. Aggregate in SQL (`GROUP BY` engine, topic and prompt) rather than loading every answer, then join ⋈ `ai_prompts` (topic) ⋈ `ai_matches` ⋈ `ai_match_assessments`, returning flat rows for aggregation, and it reuses the row shapes `summarizeAiBrands` accepts.
- [x] T021 [US1] Implement `src/server/features/ai-visibility/services/aiVisibilityMetrics.ts` with two functions:
  - `getAiVisibilityMetrics` returns `{ overall, byEngine[], byTopic[], byPrompt[] }`, each with `visibility, reachIndex, avgPosition, citationRate, sentiment{pos,neu,neg,unassessed}`.
    - Use `summarizeAiBrands` (`src/shared/ai-visibility-results.ts`) for position.
    - Reach index = Σ(engine visibility × weight) / Σ(weights of tracked engines) from `src/shared/ai-engine-weights.ts`.
    - Answers whose collection failed are excluded, and the response reports `excludedAnswers`.
  - `getAiVisibilityMovers` ranks prompts by |Δ visibility| between `[from,to]` and the previous window of equal length. It returns `{ eligible:false, reason:'min_7_days' }` when either window is shorter than 7 days. Reuse the cell logic from `src/server/features/ai-visibility/services/aiVisibilityTrend.ts`.
- [x] T022 [US1] Add one invariant test in `src/server/features/ai-visibility/services/aiVisibilityMetrics.test.ts`: seeded answers where the brand is listed 3rd and 1st give `avgPosition = 2.0`, and visibility equals mentioned/completed. Also check that the movers return ineligible for a 3-day window.
- [x] T023 [US1] Extend `loadAiResultSet` / `loadAiPageResults` in `src/server/features/ai-visibility/services/aiVisibilityResults.ts` to accept a date window plus `brand` and `sentiment` filters. Results are grouped `{ date, promptId, prompt, rows[] }`.
- [x] T024 [US1] Extend `loadAiSources` in the same file to aggregate across runs over a `period`, returning `{ url, domain, mentions, byEngine{} }`. When DataForSEO is configured, join domain metrics (`monthlyVisits`, `domainRating`) through the existing backlinks/domain services and omit them when it isn't.
  - Visits/DR columns deferred to T210: no bulk DataForSEO endpoint is wired, and per-domain paid calls on a read would bill every page view.
- [x] T025 [US1] Add server functions `getAiVisibilityMetrics` and `getAiVisibilityMovers` in `src/serverFunctions/aiVisibilityMetrics.ts`, and extend the answers and sources functions in `src/serverFunctions/ai-visibility.ts` with the new inputs from T016.
- [x] T026 [P] [US1] Add query options `aiMetricsQueryOptions` and `aiMoversQueryOptions` under the `aiVisibilityKey(projectId)` prefix in `src/client/features/ai-visibility/shared.tsx`.
- [x] T027 [P] [US1] Build `src/client/features/ai-visibility/VisibilityMetricCards.tsx`: Visibility, Reach Index (with a tooltip showing the weights source and as-of date) and Average position (1 = best), for the selected models and date range.
- [x] T028 [P] [US1] Build `src/client/features/ai-visibility/VisibilityByGroupTable.tsx`, with expandable topics showing visibility, reach, average position and the prompt count, and `src/client/features/ai-visibility/VisibilityByEngineChart.tsx`.
- [x] T029 [P] [US1] Build `src/client/features/ai-visibility/BiggestMovers.tsx`, which shows an empty state explaining "both periods need at least 7 days", and `src/client/features/ai-visibility/SentimentSplit.tsx`, which shows "brand not mentioned in analysed answers" when there are no mentions. When OpenRouter access is absent (`useSamAccess`), show a "Sentiment needs an AI model key" state with a link to the key setup, instead of an empty or zero split (FR-005).
- [x] T030 [US1] Mount the new components on the AI Visibility overview (`src/client/features/ai-visibility/PromptTrackingPage.tsx` / `PromptTrackingTabs.tsx`) and add an engine × date range header that reuses `EngineFilter.tsx` and `PromptDateRange.tsx`.
- [x] T031 [P] [US1] Add brand and sentiment filters, plus date/prompt grouping headers, to the answers view in `src/client/features/ai-visibility/PromptAnswers.tsx`.
- [x] T032 [P] [US1] Add the period segmented control (7d/14d/1m/3m/6m/1y/All), the per-engine columns and the optional Visits/DR columns to `src/client/features/ai-visibility/CitationsTab.tsx`, with `ExportMenu`.
  - Visits/DR columns deferred to T210: no bulk DataForSEO endpoint is wired, and per-domain paid calls on a read would bill every page view.
- [x] T033 [US1] Add the MCP tool `get_ai_visibility_metrics` in `src/server/mcp/tools/get-ai-visibility-metrics.ts` (input `from, to, engines?, topic?, groupBy: 'engine'|'topic'|'prompt'`; readOnly), register it in `src/server/mcp/server.ts`, and bump the three plugin.json versions.

**Checkpoint**: US1 is fully functional and testable on its own.

---

## Phase 4: User Story 2 - AI-readiness page audit (Priority: P1)

**Goal**: Audit URLs against 8 checks, with a score, fix text, a monthly URL allowance, history and CSV export.

**Independent Test**: Audit one URL and get 8 outcomes, a reading age, a style ratio, the score as passed/applicable, and fix text on click. An unreachable URL doesn't consume the allowance. The hosted limit blocks with a reset date (quickstart.md § US2).

### Implementation for User Story 2

- [x] T034 [P] [US2] Create the tables in `src/db/readiness.schema.ts` and `src/db/pg/readiness.schema.ts`:
  - `readiness_audits`: `id`, `project_id` FK, `status` enum `queued | running | completed | failed`, `url_count`, `created_by`, `created_at`, `completed_at`, `duration_ms` null.
  - `readiness_results`: `id`, `audit_id` FK cascade, `url` normalized, `status` enum `pending | checked | unreachable`, `error` null, `reading_age` real null, `question_ratio` integer null, `passed` null, `applicable` null. Unique index on `(audit_id, url)`.
  - `readiness_checks`: `result_id` FK cascade, `check` enum `howto | organization | breadcrumb | faq | structure | crawl | authority | style`, `outcome` enum `pass | fail | na`, `detail` null. PK `(result_id, check)`.

  Register the tables and generate both migrations.
- [x] T035 [P] [US2] Add Zod schemas in `src/types/schemas/readiness.ts`: `startReadinessAuditSchema` (`projectId, urls: string[1..25]`), `getReadinessAuditSchema` (`projectId, auditId`), and the result output types.
- [x] T036 [P] [US2] Implement `src/server/lib/readiness/readingAge.ts`. For English it computes Flesch–Kincaid grade + 5. For Polish it uses the Pisarek-style FOG variant. Other languages return `null`. Input is body text plus a language code. Also export `RECOMMENDED_READING_AGE` (general audience, 15–18). The `style` check passes when the reading age falls in this range and is `na` when the reading age is `null`; the question ratio never affects the outcome (FR-020).
- [x] T037 [US2] Implement the pure check functions in `src/server/lib/readiness/checks.ts`, taking `(analysis: PageAnalysis, jsonLd, robots, url, languageCode)` and returning per check `{ outcome, detail }` (research R8):
  - HowTo, FAQ, Breadcrumb and Organization, each with its not-applicable rules.
  - `structure`: one h1, no level skips, ≥1 list or table, first paragraph ≤60 words.
  - `crawl`: 2xx, indexable, and robots allows every `AI_CRAWL_CHECK_BOTS` bot via robots-parser.
  - `authority`: ≥3 of author, date, ≥2 external links, an about/contact link.
  - `style`: the reading age is in the recommended band, with the question-heading ratio reported.

  Export a `READINESS_FIX_TEXT` map keyed by `check:detail`.
- [x] T038 [US2] Add the minimal JSON-LD node extraction `extractJsonLdNodes(scripts: string[])` in `src/server/lib/schema-org/extract.ts`. It parses JSON, flattens `@graph`, normalizes `@type` arrays, and collects parse errors. US3 extends it with validation.
- [x] T039 [US2] Implement `src/server/features/readiness/repositories/ReadinessRepository.ts` with `createAudit` (inserts the audit plus pending results in one `runBatch`), `saveResult` (writes the result row plus 8 check rows in one batch; idempotent on retry by deleting and reinserting the checks for that `result_id`), `completeAudit`, `listAudits` and `getAudit`. Every function is scoped by `project_id`.
- [x] T040 [US2] Implement `src/server/features/readiness/services/ReadinessService.ts`:
  - `startAudit` normalizes and dedupes the URLs, then calls `claimAllowance('readiness_url', units=urls.length, subjectIds=resultIds)`, then creates the audit, then `startGrowthJob({kind:'readinessAudit'})`.
  - `getOverview` returns usage, the last audit, the pass rate, the most-missing check and the average reading age versus the recommended range.
  - `getAudit` and `listAudits`.
- [x] T041 [US2] Implement the `readinessAudit` handler for `GrowthJobWorkflow` in `src/server/features/readiness/services/readinessAuditJob.ts`. For each URL, in a free retryable step:
  - fetch the page through the SSRF-safe helpers in `src/server/workflows/site-audit-workflow-helpers.ts` (status, headers, `readBodyCapped`);
  - fetch robots.txt through `parseRobotsTxt` from `src/server/lib/audit/discovery.ts`;
  - run `analyzeHtml` and `extractJsonLdNodes`, then the checks, then `saveResult`.

  Unreachable URLs are saved with `status='unreachable'` and an `error`, and call `releaseAllowance`. Finally `completeAudit` runs with `duration_ms`. Register the handler in `GrowthJobWorkflow.ts`.
- [x] T042 [US2] Add one invariant test in `src/server/features/readiness/services/ReadinessService.test.ts`: an unreachable URL is excluded from the allowance after the job, a not-applicable check is excluded from `applicable`, and the score equals passed/applicable. Mock only the fetch boundary.
- [x] T043 [US2] Add server functions `startReadinessAudit`, `getReadinessOverview`, `getReadinessAudit` and `listReadinessAudits` in `src/serverFunctions/readiness.ts`.
- [x] T044 [P] [US2] Add the route `src/routes/_app/p/$projectId/readiness.tsx`: loader prefetch, `pageHead("AI readiness")`, wrapped in `ProjectWebsiteGate`. Add a nav entry under "My Site" in `src/client/navigation/items.ts`.
- [x] T045 [P] [US2] Build `src/client/features/readiness/ReadinessPage.tsx`: the usage banner ("used / limit URLs this month"), the summary cards (last audit, passed checks, most common gap, average reading age with the recommended range), and an "Add audit" dialog that accepts URLs.
- [x] T046 [P] [US2] Build `src/client/features/readiness/ReadinessResultsTable.tsx` with one column per check (✓ / ✗ / —), Reading age, Q/A style, Score, row-click fix drawer and `ExportMenu` (one row per URL, one column per check), plus `src/client/features/readiness/ReadinessHistory.tsx` (date, status, URLs, duration, passed; sortable; search by URL; `ExportMenu`). Show the Q/A style column as information only, with a tooltip saying it doesn't affect the score. Poll while the audit is `queued` or `running`.
- [x] T047 [US2] Add the MCP tools `run_ai_readiness_audit` and `get_ai_readiness_audit` in `src/server/mcp/tools/ai-readiness-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: US1 and US2 both work on their own.

---

## Phase 5: User Story 4 - Prompt Intelligence (Priority: P2)

**Goal**: Show per-prompt priority, health, fit and funnel stage, with user overrides, the funnel × group matrix, and bulk archive, restore and delete.

**Independent Test**: For 25 prompts in 5 groups, each prompt is classified, the matrix sums to 25 and names the least covered stage, overrides survive a text edit, and archived prompts stop being checked (quickstart.md § US4).

### Implementation for User Story 4

- [x] T048 [P] [US4] Add the `ai_prompt_classifications` table to `src/db/ai-visibility.schema.ts` and `src/db/pg/ai-visibility.schema.ts`. Columns:
  - `prompt_id` text PK FK → ai_prompts (cascade)
  - `priority` integer "1–5"
  - `priority_source` enum `ai | user`
  - `health` enum `healthy | average | weak`
  - `health_factor` null, key `too_generic | branded | low_intent | ambiguous | off_profile`
  - `fit` enum `fits | partial | off_profile`
  - `funnel_stage` enum `awareness | consideration | comparison | decision`
  - `funnel_source` enum `ai | user`
  - `model` null
  - `classified_at`

  Generate both migrations.
- [x] T049 [P] [US4] Add Zod schemas in `src/types/schemas/promptIntelligence.ts`: the filters (`from, to, engines?, priority?, health?, archived?`), `overridePromptClassificationSchema` (`promptId, priority?: 1..5, funnelStage?`) and `bulkPromptActionSchema` (`promptIds[], action: 'archive'|'restore'|'delete'`).
- [x] T050 [US4] Implement `src/server/features/prompt-intelligence/repositories/PromptClassificationRepository.ts`. Its upsert never overwrites `priority` when `priority_source='user'`, or `funnel_stage` when `funnel_source='user'`. Also add `listForProject` and `funnelMatrix`, which counts active prompts per `(topic, funnel_stage)`.
- [x] T051 [US4] Implement the `promptClassification` handler in `src/server/features/prompt-intelligence/services/promptClassificationJob.ts`. It loads unclassified or stale active prompts, the project context (`ProjectContextService.renderProjectContextMarkdown`) and the competitors, then makes one structured LLM call per batch of ≤25 prompts, billed as `ai_prompt_classification`, and upserts the results. Register it in `GrowthJobWorkflow.ts`.
- [x] T052 [US4] Start the classification after tracker saves. In `src/server/features/ai-visibility/services/aiVisibilityConfiguration.ts`, after a patch that adds or edits prompts, call `startGrowthJob({kind:'promptClassification', subjectId: <random uuid>})`. When a prompt's text is edited (old prompt archived, new one created), copy the user-set overrides to the new prompt id inside the same `runBatch`.
- [x] T053 [US4] Implement `src/server/features/prompt-intelligence/services/PromptIntelligenceService.ts`:
  - `getPromptIntelligence` returns `{ summary{priority, health, fit, count, awaiting}, funnel, leastCoveredStage, prompts[] }`, with per-prompt visibility, citation and average position taken from `aiVisibilityMetrics`.
  - `overrideClassification`.
  - `bulkAction`: archive and restore reuse `archivePromptIds` and re-add semantics. Delete is allowed only for archived prompts and returns `VALIDATION_ERROR` otherwise.
- [x] T054 [US4] Add one invariant test in `src/server/features/prompt-intelligence/services/PromptIntelligenceService.test.ts`: a user override survives reclassification and a prompt text edit, and deleting a non-archived prompt is rejected.
- [x] T055 [US4] Add the server functions in `src/serverFunctions/promptIntelligence.ts`: `getPromptIntelligence`, `overridePromptClassification` and `bulkPromptAction`.
- [x] T056 [P] [US4] Add the route `src/routes/_app/p/$projectId/prompt-intelligence.tsx` and a nav entry under "AI Visibility". The page always renders the prompt table and visibility columns. When OpenRouter access is absent, the classification cards and columns show an inline `OpenRouterKeyGate` notice ("ratings need an AI model key") instead of the "awaiting rating" count, and T052 skips starting the job (FR-005).
- [x] T057 [P] [US4] Build `src/client/features/prompt-intelligence/PromptIntelligenceSummary.tsx`, with 4 cards: business priority, prompt health with its limiting factor, fit to business, and prompts in set (with the awaiting-rating count).
- [x] T058 [P] [US4] Build `src/client/features/prompt-intelligence/FunnelMatrix.tsx`, a group × stage table that marks the least covered stage in the header.
- [x] T059 [P] [US4] Build `src/client/features/prompt-intelligence/PromptIntelligenceTable.tsx`:
  - Monitored/Archive tabs and filters for tag (topic), priority and health.
  - Group-by-topic rows with averages.
  - Columns: priority, health, visibility, citations and average position.
  - Inline override menus and `TableBulkActionBar` for archive, restore and delete. Delete asks for confirmation that history will be removed.
  - `DataTableToolbar` search over prompt text and group, sortable column headers (`SortableHeader`) for priority, health, visibility, citations and average position, and `ExportMenu` (FR-004).
- [x] T060 [US4] Add the MCP tools `get_prompt_intelligence` and `update_prompt_classification` in `src/server/mcp/tools/prompt-intelligence-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: US4 works on its own and gives US7 its priorities.

---

## Phase 6: User Story 3 - Schema check, generate, deploy and re-check loop (Priority: P2)

**Goal**: Check page or site markup, recommend fixes, generate markup from the profile, mark it deployed, and confirm it with a re-check, keeping a history grouped by site.

**Independent Test**: Check a page with no markup, generate Organization markup, deploy it, mark it deployed, and see the re-check resolve the recommendation (quickstart.md § US3).

### Implementation for User Story 3

- [x] T061 [P] [US3] Create `project_profiles` and `project_profile_links` in `src/db/project-profile.schema.ts` and `src/db/pg/project-profile.schema.ts`:
  - `project_profiles`: `project_id` PK FK 1:1, `legal_name`, `logo_url` "validated http(s)", `street`, `locality`, `region`, `postal_code`, `country_code`, `phone`, `email`, `founding_date` "`YYYY` or `YYYY-MM-DD`" (all nullable), plus `updated_at` and `updated_by`.
  - `project_profile_links`: `id`, `project_id` FK, `url`, unique per project.

  Generate both migrations.
- [x] T062 [P] [US3] Create the tables in `src/db/schema-markup.schema.ts` and `src/db/pg/schema-markup.schema.ts`:
  - `schema_checks`: `mode` enum `page | site`, `root_url`, `domain`, `status` enum `queued | running | completed | failed`, timestamps.
  - `schema_check_pages`: `status` enum `checked | unreachable | no_schema | has_issues | ok`.
  - `schema_page_types`: PK `(page_id, type)`.
  - `schema_page_issues`: `severity` enum `critical | recommended | parse_error`.
  - `schema_recommendations`:
    - `stage` enum `generate | deploy | recheck | resolved | dismissed`
    - `priority` "1–5"
    - `scope` enum `site | page`
    - `reason_key`
    - `source_check_id` FK
    - `generated_markup` null
    - `deployed_at` and `resolved_at` null
    - a partial unique index on `(project_id, domain, schema_type, coalesce(page_url,''))` where `stage NOT IN ('resolved','dismissed')`

  Generate both migrations.
- [x] T063 [P] [US3] Add Zod schemas in `src/types/schemas/schemaMarkup.ts` (`startSchemaCheckSchema` `{projectId, mode, url}`; recommendation id inputs; overview filters `result?, type?, groupBySite?`) and in `src/types/schemas/projectProfile.ts` (the typed profile fields plus `sameAs: url[]`).
- [x] T064 [P] [US3] Implement the rules table `src/server/lib/schema-org/rules.ts` with required and recommended properties for Organization, LocalBusiness, WebSite, WebPage, BreadcrumbList, FAQPage, HowTo, Article/BlogPosting, Product and Service. Add `validateJsonLd(nodes)` to `src/server/lib/schema-org/extract.ts`, returning types found plus issues `{type, property, severity}`.
- [x] T065 [P] [US3] Implement deterministic generators in `src/server/lib/schema-org/generate.ts`: `generateOrganization(profile, project)` (LocalBusiness when an address is set), `generateWebSite`, `generateBreadcrumb(url)`, `generateFaq(analysis)` from question headings and the paragraph after each, and `generateArticle(analysis, url)`. Each returns pretty JSON-LD plus `instructions[]` ("paste into `<head>` of …").
- [x] T066 [US3] Implement `src/server/features/project-profile/services/ProjectProfileService.ts` with a repository: `getProfile` and `updateProfile`, using `runBatch` to replace the links.
- [x] T067 [US3] Implement `src/server/features/schema-markup/repositories/SchemaMarkupRepository.ts`: check, page, type and issue writes (idempotent per page by deleting and reinserting its children), plus recommendation upsert and stage transitions, all scoped by `project_id`.
- [x] T068 [US3] Implement the `schemaCheck` handler in `src/server/features/schema-markup/services/schemaCheckJob.ts`.
  - **Page mode** fetches one URL.
  - **Site mode** discovers URLs with `discoverSiteUrls` (`src/server/lib/scrape.ts`), or from the latest `audit_pages` when that is newer than 7 days. It is capped by `claimAllowance('schema_site_page')` and runs fetch → `analyzeHtml` → `extractJsonLdNodes` → `validateJsonLd` → save.
  - After the check, it derives site-level recommendations (missing Organization/WebSite on the home page; missing Breadcrumb on deep pages; critical issues) with priority and `reason_key`. A recommendation in `recheck` becomes `resolved` when the type is now present without critical issues, and goes back to `deploy` otherwise.

  Register the handler in `GrowthJobWorkflow.ts`.
- [x] T069 [US3] Implement `src/server/features/schema-markup/services/SchemaMarkupService.ts` with `startCheck`, `getOverview` (recommendations plus history grouped by domain, with result and type filters), `generateMarkup` (stage `generate → deploy`, stores `generated_markup`), `markDeployed` (stage → `recheck`, starts a page-mode check of the affected URL), and `dismiss`.
- [x] T070 [US3] Add one invariant test in `src/server/features/schema-markup/services/SchemaMarkupService.test.ts`: the stage moves generate → deploy → recheck, and a re-check that finds a valid Organization node resolves the recommendation while a missing one returns it to `deploy`.
- [x] T071 [US3] Add the server functions in `src/serverFunctions/schema.ts` (`startSchemaCheck`, `getSchemaOverview`, `generateSchemaMarkup`, `markSchemaDeployed`, `dismissSchemaRecommendation`) and in `src/serverFunctions/projectProfile.ts` (`getProjectProfile`, `updateProjectProfile`).
- [x] T072 [P] [US3] Add the route `src/routes/_app/p/$projectId/schema.tsx` and a nav entry under "My Site".
- [x] T073 [P] [US3] Build `src/client/features/schema-markup/SchemaLoopBanner.tsx` (check → generate → deploy → re-check stepper showing the current stage; dismissible) and `src/client/features/schema-markup/SchemaCheckForm.tsx` (single page / whole site toggle, URL defaults to the project domain).
- [x] T074 [P] [US3] Build `src/client/features/schema-markup/SchemaRecommendations.tsx` (type, recommendation, site, why now, priority bars, Generate/Download/Mark deployed actions, and a code dialog with copy button and instructions) and `src/client/features/schema-markup/SchemaHistory.tsx` (filters for result and type, group by site, search, and a "Check again" row action).
- [x] T075 [P] [US3] Build `src/client/features/project-profile/ProjectProfileForm.tsx`, a TanStack Form for the typed profile fields and sameAs links, used from the schema page when the profile is incomplete. US6 mounts it later under Knowledge → Company profile.
- [x] T076 [US3] Add the MCP tools `check_schema_markup`, `get_schema_recommendations` and `generate_schema_markup` in `src/server/mcp/tools/schema-markup-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: US3 works on its own. Fix text from the US2 audit can link to the schema page.

---

## Phase 7: User Story 6 - Knowledge base and company profile (Priority: P2)

**Goal**: Provide project and shared catalogs, document uploads (PDF/DOCX/TXT/MD/HTML, text, URL), material coverage, a 30-day trash, catalogs created from groups, and the company profile tab.

**Independent Test**: Create a catalog, upload 2 documents, move the catalog to the shared base, see it from another project in the same organization (but not from another organization), then delete and restore a document (quickstart.md § US6).

### Implementation for User Story 6

- [x] T077 [US6] Add the dependencies `unpdf` and `fflate` to `package.json` with `pnpm add`. Check the Worker bundle size with the existing bundle check.
- [x] T078 [P] [US6] Create the tables in `src/db/knowledge.schema.ts` and `src/db/pg/knowledge.schema.ts`:
  - `knowledge_catalogs`:
    - `organization_id` FK cascade, always set
    - `project_id` null FK cascade, where "NULL = shared base"
    - `parent_id` null self-FK
    - `topic` null
    - `name`
    - `deleted_at` null
    - timestamps
    - a partial unique index on `(organization_id, name)` where `project_id IS NULL AND deleted_at IS NULL`, and another on `(project_id, name)` where `deleted_at IS NULL`
  - `knowledge_documents`: `organization_id`, `catalog_id` FK cascade, `kind` enum `file | text | url`, `name`, `mime_type` null, `source_url` null, `char_count`, `status` enum `processing | ready | failed`, `error` null, `deleted_at` null, `created_by`, timestamps.
  - `knowledge_document_texts`: `document_id` PK FK cascade, `content` "≤ 200,000 chars".
  - `knowledge_document_materials`: PK `(document_id, material)`, `material` enum `hard_numbers | case_studies | scope_audience | source_urls | differentiators`.
  - `knowledge_usage`: `organization_id` text PK FK → organizations (cascade), `chars` integer "sum of `char_count` over live (not trashed, not purged) documents", `updated_at`.

  Generate both migrations.
- [x] T079 [P] [US6] Add Zod schemas in `src/types/schemas/knowledge.ts`: `listKnowledgeSchema` (`base: 'project'|'shared'|'all'|'trash', catalogId?, q?`), catalog create/rename/move/delete/restore inputs, `addKnowledgeTextSchema`, `addKnowledgeUrlSchema`, and an upload validator for "≤10 MB; pdf/docx/txt/md/html" (validate the extension and the magic bytes).
- [x] T080 [P] [US6] Implement `src/server/lib/knowledge/extractPdf.ts` (lazy `import('unpdf')`, text only), `src/server/lib/knowledge/extractDocx.ts` (`fflate` unzip of `word/document.xml` + `htmlparser2` text) and `src/server/lib/knowledge/extractText.ts` (dispatches by type; HTML through `analyzeHtml().bodyText`; output trimmed to 200,000 characters).
- [x] T081 [US6] Implement `src/server/features/knowledge/repositories/KnowledgeRepository.ts`. Every query filters on `organization_id`, and project-scoped reads add `(project_id = ? OR project_id IS NULL)`. Add `listTree`, `listDocuments` with `char_count` and coverage as a union of materials, `createCatalog`, `rename`, `move`, `softDelete`, `restore`, `purgeOlderThan(30 days)`, and the guarded usage statements `admitChars(tx, organizationId, n, limit)` and `releaseChars(tx, organizationId, n)`. `admitChars` is `INSERT INTO knowledge_usage … ON CONFLICT (organization_id) DO UPDATE SET chars = knowledge_usage.chars + :n WHERE knowledge_usage.chars + :n <= :limit`. It is portable across SQLite and Postgres; the caller checks that one row was affected. Never sum the documents and then insert. A move into the shared base that hits the name-uniqueness index maps to `AppError('CONFLICT')`.
- [x] T082 [US6] Implement `src/server/features/knowledge/services/KnowledgeService.ts`:
  - `createCatalogsFromTopics` creates one catalog per distinct active `ai_prompts.topic` that doesn't already have one.
  - `uploadDocument`, `addText` and `addUrl`:
    - In one `runBatch`, run `admitChars(n = char_count, limit = limitFor('knowledge_chars'))`, insert the document as `processing`, and store the extracted text. When `admitChars` affects zero rows, roll back and throw `AppError('ALLOWANCE_EXHAUSTED', { limit, used, resetsAt: null })`. Off hosted, the limit is unbounded.
    - URLs are fetched with `readPages` from `src/server/lib/scrape.ts`, with a 200,000-character cap for this caller.
    - Then call `startGrowthJob({kind:'knowledgeIngest'})`.
  - `list` and `move`.
  - `delete` calls `releaseChars` for each trashed document in the same batch. `restore` re-admits through `admitChars`; when the limit is reached, the restore is refused with `ALLOWANCE_EXHAUSTED`.
- [x] T083 [US6] Implement the `knowledgeIngest` handler in `src/server/features/knowledge/services/knowledgeIngestJob.ts`. It makes one structured LLM call that tags materials (billed as `knowledge_ingest`), inserts `knowledge_document_materials`, and sets the status to `ready`, or `failed` with an `error`. When OpenRouter access is absent, it skips tagging and sets `ready` with no materials. Register it in `GrowthJobWorkflow.ts`.
- [x] T084 [US6] Register the daily purge of trash older than 30 days in the T012 maintenance hook (`src/server.ts`), and add the knowledge tables to the account- and organization-deletion cleanup in `src/server/account-deletion/storage.ts` if cascades don't already cover them.
- [x] T085 [US6] Add one invariant test in `src/server/features/knowledge/services/KnowledgeService.test.ts`: a shared-base catalog is visible from a second project in the same organization and invisible to another organization, and a name clash on a move into the shared base returns `CONFLICT`. It also checks that two concurrent uploads which together exceed `knowledge_chars` admit exactly one, and that trashing a document frees its characters for a new upload.
- [x] T086 [US6] Add the server functions in `src/serverFunctions/knowledge.ts`: `listKnowledge`, `createCatalog`, `renameCatalog`, `moveCatalog`, `deleteItems`, `restoreItems`, `createCatalogsFromTopics`, `uploadKnowledgeDocument` (POST taking FormData, validated by T079), `addKnowledgeText` and `addKnowledgeUrl`.
- [x] T087 [P] [US6] Add the route `src/routes/_app/p/$projectId/knowledge.tsx` with tabs Folders | Company profile (`validateSearch` `tab`), and a nav entry under "Build visibility". Uploads and catalogs work without an AI key. When OpenRouter access is absent, the coverage column shows "not tagged — needs an AI model key", and `knowledgeIngest` marks documents `ready` without material tags instead of `failed` (FR-005).
- [x] T088 [P] [US6] Build `src/client/features/knowledge/KnowledgeSetupBanner.tsx`, a 3-step guide (complete the profile → create catalogs → close the checklists) whose step state comes from the data. It is dismissible.
- [x] T089 [P] [US6] Build `src/client/features/knowledge/KnowledgeTree.tsx` (Whole base / Project base / Shared base / Trash, with drag or "Move to shared" action) and `src/client/features/knowledge/KnowledgeTable.tsx` (name with catalog chip, content type, characters, coverage n/5, updated, row menu, search and `ExportMenu`).
- [x] T090 [P] [US6] Build `src/client/features/knowledge/AddDocumentsDialog.tsx` (file drop, paste text, URL; shows the limits) and `src/client/features/knowledge/CompanyProfileTab.tsx`, which combines the business overview and positioning sections from project context (through the existing project-context server functions) with `ProjectProfileForm` from T075.
- [x] T091 [US6] Add the MCP tools `list_knowledge` and `add_knowledge_document` (text or URL only) in `src/server/mcp/tools/knowledge-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: US6 works on its own and feeds US5 and US7.

---

## Phase 8: User Story 5 - Brand analysis (Priority: P2)

**Goal**: Provide a sentiment trend, competitive gaps by severity, a contextual gap table with explanations backed by evidence, a consistency audit, and a run history timeline.

**Independent Test**: After at least 1 completed tracking run, start an analysis: a history point appears, and the gap rows show a leader, a gap % and both explanations linked to answers. Depleted credits refuse the run (quickstart.md § US5).

### Implementation for User Story 5

- [x] T092 [P] [US5] Create the tables in `src/db/brand-analysis.schema.ts` and `src/db/pg/brand-analysis.schema.ts`:
  - `brand_analysis_runs`: `status` enum `queued | running | completed | failed`, `window_start`, `window_end`, `answers_analysed` null, `created_by`, timestamps, and a partial unique index "one active run (`queued` or `running`) per project".
  - `brand_analysis_topics`: `topic`, `prompt_count`, `leader_name`, `leader_domain`, `leader_engines`, `engines_total`, `leader_avg_position` null, `gap_pct` "0–100", `why_leader_wins`, `why_we_miss`.
  - `brand_analysis_evidence`: PK `(topic_id, observation_id)`, with the observation FK cascading.
  - `brand_analysis_statements`: `observation_id` FK, `statement`, `conflicts_with` (the section key), `explanation`.

  Generate both migrations.
- [x] T093 [P] [US5] Add Zod schemas in `src/types/schemas/brandAnalysis.ts`: `startBrandAnalysisSchema` (`projectId, from?, to?`), `getBrandAnalysisSchema` (`runId?`), and `topicIdSchema`.
- [x] T094 [US5] Implement `src/server/features/brand-analysis/repositories/BrandAnalysisRepository.ts`: `createRun` (insert-first; a violation of the active-run index maps to `CONFLICT` "analysis already running"), `saveTopics` with evidence in one `runBatch` (idempotent by deleting the run's children first), `saveStatements`, `completeRun`, `listRuns`, `getRun` and `getEvidence`.
- [x] T095 [US5] Implement the `brandAnalysis` handler in `src/server/features/brand-analysis/services/brandAnalysisJob.ts`:
  - **Step 1 (free)** groups observations in the window by topic and computes, per topic, the leading tracked brand (engine coverage, average position via `summarizeAiBrands`) and `gap_pct` = leader visibility − own visibility.
  - **Step 2 (paid, single attempt)**: one structured LLM call per topic for `why_leader_wins` and `why_we_miss`. Inputs are sampled answers (by observation id), the profile and the matching knowledge excerpts. The output must cite observation ids, and ids not in the input are dropped.
  - **Step 3 (paid)**: the consistency audit compares own-brand mention sentences with the project context sections and returns contradictions with an observation id and a section key.
  - All paid steps are billed as `brand_analysis`.

  Register the handler in `GrowthJobWorkflow.ts`.
- [x] T096 [US5] Implement `src/server/features/brand-analysis/services/BrandAnalysisService.ts`:
  - `estimate` returns credits and seconds from the answer count.
  - `start` checks the credits with `getUsageCreditsRemaining` on hosted, plus `claimAllowance('brand_analysis')`, then calls `createRun` and `startGrowthJob`.
  - `get` returns the runs, a sentiment trend (daily share of `ai_match_assessments` for own matches from US1), gaps by severity (<33 low, 33–66 moderate, >66 critical), counts (topics, unique leaders, gaps), topics and statements.
  - `getEvidence`.
  - `createRecommendationFromGap` writes to `content_recommendations` once US7 exists. Until then, gate it behind the table's existence and add it in T110.
- [x] T097 [US5] Add one invariant test in `src/server/features/brand-analysis/services/BrandAnalysisService.test.ts`: a second `start` while a run is active returns `CONFLICT`, and evidence ids the model invents (not among the inputs) are not persisted. Mock only the LLM call.
- [x] T098 [US5] Add the server functions in `src/serverFunctions/brandAnalysis.ts`: `estimateBrandAnalysis`, `startBrandAnalysis`, `getBrandAnalysis` and `getBrandGapEvidence`.
- [x] T099 [P] [US5] Add the route `src/routes/_app/p/$projectId/brand-analysis.tsx`, wrapped in `OpenRouterKeyGate` and `AiResearchSetupGate`, with a nav entry under "AI Visibility".
- [x] T100 [P] [US5] Build `src/client/features/brand-analysis/BrandAnalysisHeader.tsx` (last run timestamp, Run analysis button with the estimated time, plan-limit banner on `INSUFFICIENT_CREDITS` or `ALLOWANCE_EXHAUSTED`) and `src/client/features/brand-analysis/AnalysisHistory.tsx` (a timeline of runs; selecting one loads it).
- [x] T101 [P] [US5] Build `src/client/features/brand-analysis/SentimentTrendChart.tsx` (positive, negative and neutral lines), `src/client/features/brand-analysis/GapSeverityChart.tsx` (stacked critical, moderate, low per run) and the cards for brand sentiment, consistency audit, topics detected, unique leaders and context gaps. Show explanatory empty states when there is no data.
- [x] T102 [P] [US5] Build `src/client/features/brand-analysis/ContextGapTable.tsx`: topic with its grouped-prompt count; leader chip with "x/y models, avg pos"; gap % bar coloured by severity; why the leader wins; why we're missing. Row click opens an evidence drawer listing the supporting answers. Add `DataTableToolbar` search over topic and leader, sortable gap % and leader columns, and `ExportMenu` (FR-004).
- [x] T103 [US5] Add the MCP tools `run_brand_analysis` and `get_brand_analysis` in `src/server/mcp/tools/brand-analysis-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: US5 works on its own.

---

## Phase 9: User Story 7 - Content studio (Priority: P3)

**Goal**: Provide prioritised recommendations, a 3-path new-article entry, the 5-step wizard, grounded generation, a library with status, indexing and citations, and a monthly chart.

**Independent Test**: Start from a "write" recommendation, finish the wizard with 1 document, get an article with marks on unverified claims, publish it, request indexing, and see the library status progress and the recommendation leave the "write" tab (quickstart.md § US7).

### Implementation for User Story 7

- [x] T104 [P] [US7] Create the tables in `src/db/content.schema.ts` and `src/db/pg/content.schema.ts`:
  - `content_recommendations`:
    - `type` enum `write | publish | index | optimize | sponsor`
    - `prompt_id` null FK (set null)
    - `content_item_id` null FK (cascade)
    - `url` null
    - `reason_key`
    - `priority`
    - `source` enum `visibility | brand_gap | schema | readiness | ads`
    - `dedupe_key`
    - `status` enum `open | done | dismissed`
    - unique `(project_id, dedupe_key)`
  - `content_items`:
    - `origin` enum `prompt | title | optimize`
    - `title`
    - `style`
    - `status` enum `brief | draft | ready | published | tracked`
    - `generation_status` enum null `queued | running | failed`
    - `author_id`
    - `publication_url` null, normalized
    - `published_at` null
    - `index_state` enum null `submitted | indexed | not_indexed | unknown`
    - `index_checked_at` null
  - `content_versions`: `kind` enum `brief | generated | edited | source_import`, `body_markdown`, `created_by`, `created_at`.
  - `content_item_sources`: `document_id` null FK (set null), `title`, `excerpt` "≤ 4,000 chars".
  - `content_version_changes`: `id`, `version_id` FK → content_versions (cascade), `position` integer, `check` null (readiness check enum), `summary`, `before_text` null, `after_text` null.

  Generate both migrations.
- [x] T105 [P] [US7] Add Zod schemas in `src/types/schemas/content.ts`: overview filters, `createContentItemSchema` (`origin, promptId?, title?, sourceText?, sourceUrl?`), `saveContentStepSchema` (`itemId, step: 'knowledge'|'style'|'brief', documentIds?, style?, briefMarkdown?`), `saveContentVersionSchema`, `updateContentStatusSchema` (`status, publicationUrl?`; a URL is required when the status is `published`), and `requestIndexingSchema` (`itemIds[]`).
- [x] T106 [P] [US7] Add the style presets in `src/shared/content-styles.ts` (expert guide, how-to, comparison, FAQ answer, case study), each `{ key, label, description, promptHints }`.
- [x] T107 [US7] Implement `src/server/features/content/repositories/ContentRepository.ts`: CRUD for items, versions, sources and recommendations scoped by `project_id`. Add `upsertRecommendations(projectId, rows)` keyed by `dedupe_key` (marking stale open rows `done`), `citationCounts(projectId, urls[])` from `ai_sources` by normalized URL, and `monthlyCounts(projectId, from, to)` for written, published and indexed items.
- [x] T108 [US7] Implement `src/server/features/content/services/contentRecommendations.ts` with `refreshRecommendations(projectId)` applying the rules from research R16:
  - `write`: a priority ≥ 3 prompt with no content item.
  - `publish`: a ready item that isn't published.
  - `index`: published but not indexed.
  - `optimize`: published 4 weeks or more with 0 citations.
  - `sponsor`: a prompt with no ads in an ad-collected engine (US9; skipped until it exists).

  Order by priority, then visibility gap.
- [x] T109 [US7] Call `refreshRecommendations` after AI visibility runs complete (end of `src/server/workflows/AiVisibilityWorkflow.ts`), after brand analysis completes (`brandAnalysisJob.ts`) and after schema checks complete (`schemaCheckJob.ts`). Use `runAfterResponse`-safe, non-failing calls.
- [x] T110 [US7] Implement `createRecommendationFromGap` in `src/server/features/brand-analysis/services/BrandAnalysisService.ts` (from T096), writing a `write` recommendation with `source='brand_gap'`.
- [x] T111 [US7] Implement the `articleGeneration` handler in `src/server/features/content/services/articleGenerationJob.ts`. The input is the latest brief version, the selected source excerpts (`content_item_sources`), the profile and context markdown, the style preset and the tracker language. Use structured output `{ title, sections[{ heading, paragraphs[{ text, sourceIds[] }] }] }`, render it to markdown, and wrap paragraphs with an empty `sourceIds` in an unverified mark. Billing is `content_generation`, and the step is a single attempt. Save a `generated` version and set the status to `draft`.
  - **Optimize path** (`origin='optimize'`): the input is the latest `source_import` version plus the failed readiness checks and their fix texts (T037, `READINESS_FIX_TEXT`). The structured output adds `changes[{ check?: ReadinessCheck, summary, before?, after? }]`. Save the result as a `generated` version and store the change list in a new `content_version_changes` child table (`version_id` FK cascade, `position`, `check` null, `summary`, `before_text` null, `after_text` null). The table is declared in T104; don't put the change list in JSON. Re-run the readiness checks on the revised markdown and return the before/after pass counts.
  - Register the handler in `GrowthJobWorkflow.ts`.
- [x] T112 [US7] Implement `src/server/features/content/services/ContentService.ts`:
  - `getOverview` returns the chart, indexation rate, recommendations (filterable by type with counts) and library (filters for status and index state, with citations joined in).
  - `createItem`:
    - From a prompt: the title is derived from the prompt.
    - From a title: one cheap LLM call proposes a prompt to measure, which the user can accept or skip.
    - Optimize: the source is imported via `readPages` (URL), pasted text, or an upload through the `extractText` from T080. The readiness checks from T037 run on the source, are saved as the item's baseline, and feed the optimize path of T111. `generateArticle` on an optimize item produces a revised version plus a change list rather than a new article.
  - `saveStep`: knowledge selection snapshots each document's first 4,000 characters into `content_item_sources`, and the response returns coverage n/5 plus the missing material types.
  - `generateArticle`: `claimAllowance('article')` then `startGrowthJob`.
  - `saveVersion`.
  - `updateStatus` normalizes the URL and sets `tracked` automatically when citations > 0.
  - `requestIndexing` calls `IndexNowService.submitUrls`, then `GscService.inspectUrls` when GSC is connected, ignoring `GscNotConnectedError`, and sets `index_state`.
- [x] T113 [US7] Add one invariant test in `src/server/features/content/services/ContentService.test.ts`: a `write` recommendation is marked `done` once an item exists for its prompt, an item whose `publication_url` appears in `ai_sources` reports citations = 1 and status `tracked`, and a user-set brief survives generation.
- [x] T114 [US7] Add the server functions in `src/serverFunctions/content.ts`: `getContentOverview`, `createContentItem`, `saveContentStep`, `generateArticle`, `saveContentVersion`, `updateContentStatus` and `requestIndexing`.
- [x] T115 [P] [US7] Add the routes `src/routes/_app/p/$projectId/content.tsx` (tabs: My content | Topic maps placeholder hidden behind a flag | Templates = style presets) and `src/routes/_app/p/$projectId/content/new.tsx` (wizard; `validateSearch` `{ itemId?, step? }`). Add a nav entry under "Build visibility". Wrap the wizard route in `OpenRouterKeyGate`. The My content page (recommendations, library, chart, publish and indexing actions) stays usable without a key, and the "New article" options show the gate when there is no key (FR-005).
- [x] T116 [P] [US7] Build `src/client/features/content/ContentLoopBanner.tsx` (generate → publish → index → track citations stepper, dismissible) and `src/client/features/content/ContentChart.tsx` (monthly written, published and indexed lines with indexation rate over the selected range).
- [x] T117 [P] [US7] Build `src/client/features/content/RecommendationsTable.tsx` (type tabs with counts, recommendation, related prompt, why, search, `ExportMenu`, row action that starts the matching flow) and `src/client/features/content/LibraryTable.tsx` (status tabs, indexing filter, name, related prompt, status, author, publication, indexing, citations, bulk "Request indexing (n)").
- [x] T118 [P] [US7] Build `src/client/features/content/NewArticleMenu.tsx` with 3 options: write for a monitored prompt (recommended), write from your own title, optimize existing.
- [x] T119 [US7] Build the wizard in `src/client/features/content/wizard/`:
  - `WizardShell.tsx`: 5 steps (Prompt, Knowledge, Style, Brief, Article), Back/Next footer, and the selected-characters budget.
  - `KnowledgeStep.tsx`: the knowledge table from US6 with type filter and search, the coverage panel (n/5 with the missing types), the brand-input card with edit link, and an inline "Add documents".
  - `StyleStep.tsx`.
  - `BriefStep.tsx`: editable markdown.
  - `ArticleStep.tsx`: polls generation, an editor with unverified-claim highlights, save version, mark ready, publish with URL, request indexing. For optimize items it also shows the change list (`content_version_changes`), each change linked to the readiness check it fixes, and the before/after readiness pass count (e.g. "3/7 → 6/7").
- [x] T120 [US7] Add the MCP tools `get_content_recommendations`, `generate_article` and `get_content_item` in `src/server/mcp/tools/content-tools.ts`, register them, and bump the plugin versions.

**Checkpoint**: The full loop works, from recommendation to tracked citation.

---

## Phase 10: User Story 8 - AI and crawler traffic (Priority: P3)

**Goal**: Ingest bot hits from Cloudflare Logpush or a server snippet, verify bots, and show the AI and SEO crawler views, crawl health, ChatGPT-User fetches, sitemap coverage, GA4 AI referrals and logs.

**Independent Test**: Connect a site, post a GPTBot hit, a ChatGPT-User hit and a spoofed GPTBot 404. After the rollup day, the totals, platform share, the `/pricing` ChatGPT fetch, the 4xx problem row (verified only) and sitemap coverage all update. A wrong token returns 401 and an oversize body returns 413 (quickstart.md § US8).

### Implementation for User Story 8

- [x] T121 [P] [US8] Create the tables in `src/db/traffic.schema.ts` and `src/db/pg/traffic.schema.ts`:
  - `traffic_sites`: `project_id` FK unique ("one site per project"), `method` enum `cloudflare_logpush | snippet`, `token_hash` unique (SHA-256), `token_hint` "last 4 chars", `last_hit_at` null, `sitemap_url` null, `sitemap_synced_at` null, `created_at`.
  - `bot_hits`: `site_id` FK cascade, `ts`, `bot_id`, `verified` bool, `path`, `status`, `redirect_to` null, `response_ms` null, index `(site_id, ts)`.
  - `bot_hit_daily`: PK `(site_id, day, bot_id, verified, path, status_class)`, with `hits`, `total_ms` and `ms_samples`.
  - `traffic_sitemap_urls`: PK `(site_id, path)`, with `source`, `lastmod` null and `synced_at`.

  Generate both migrations.
- [x] T122 [P] [US8] Add Zod schemas in `src/types/schemas/traffic.ts`: the setup inputs (`method`), view filters (`from, to, bots?, statusClass?, cursor?`), sitemap filters (`status?: 'recent'|'stale'|'never', bot?, period?, q?`), and the two ingest body schemas from `contracts/bot-hits-ingest.md`: the Logpush NDJSON line with the fields `EdgeStartTimestamp, ClientRequestUserAgent, ClientIP, ClientRequestPath, EdgeResponseStatus, OriginResponseDurationMs, ClientRequestHost`, and the snippet `{ events: [{ ts, ua, ip, host, path, status, redirect, ms }] }`.
- [x] T123 [P] [US8] Implement `src/server/lib/bot-verification.ts`:
  - `refreshBotIpRanges(env)` fetches each `ip_ranges` URL from `src/shared/ai-bots.ts` and stores the CIDR lists in KV.
  - `verifyBot(bot, ip, headers)` checks the IP against the cached CIDRs, does reverse-DNS forward-confirm through DNS-over-HTTPS (the same style as `src/server/lib/audit/url-policy.ts`) for `rdns` bots, verifies a web-bot-auth signature when present using the installed `web-bot-auth` package, and returns false for `none`.
  - Results are memoized per request.
- [x] T124 [US8] Extend sitemap parsing in `src/server/lib/audit/discovery.ts` to keep `<lastmod>` per URL, exposed through a sitemap-entries function used by traffic. Existing callers keep their current return shape.
- [x] T125 [US8] Implement `src/server/features/traffic/repositories/TrafficRepository.ts`:
  - Site CRUD, and lookup by `token_hash`.
  - `insertHits` (batches of 100) plus `upsertDaily` using `ON CONFLICT DO UPDATE SET hits = hits + excluded.hits` (portable).
  - Aggregates for the overview, the AI tab, the SEO tab and logs: totals, unique pages, average per day with peak, shares by platform, top pages, crawl health by status class with problem rows, and ChatGPT-User fetches. Verified rows only, with categories from the catalog.
  - Sitemap replace, and coverage via `MAX(day)` per path (recent ≤ 7 days, stale, never).
  - `purgeHitsOlderThan(30 days)`.
- [x] T126 [US8] Implement `src/server/features/traffic/services/botHitIngest.ts`, `ingestBotHits(request, env)`:
  - Validate the bearer token shape (`osb_` + base64url, 32 bytes) before any DB read.
  - Hash it and look up the site.
  - Enforce body ≤ 1 MB and ≤ 5,000 events (413). Handle gzip.
  - Answer Logpush ownership-challenge bodies with 200.
  - Parse either format.
  - Drop events whose host isn't the project domain or a subdomain of it, and events with non-catalog user agents.
  - Verify each bot, drop the IP, insert the hits and upsert the daily rollups.
  - Update `last_hit_at`.
  - Return `202 {accepted, ignored}`.
- [x] T127 [US8] Add the public route `src/routes/api/bot-hits.ts` (`server.handlers.POST`, no component), which calls `ingestBotHits`, applies the optional `env.BOT_HITS_RATE_LIMIT?.limit({ key: tokenHint })` (429), and runs under the `withPgClient` scope from the `server.ts` fetch wrapper.
  - Add `{ path: '/api/bot-hits', methods: ['POST'] }` to `public` in `everyapp.config.ts`, and the matching branch in `handleEveryAppRequest` in `src/server.ts`.
  - Add the `BOT_HITS_RATE_LIMIT` RateLimit binding (namespaceId 1006) in `deploy/alchemy/alchemy.run.ts` and as an optional binding type in `src/env.d.ts`.
  - Add `traffic_sites` to `EXCLUDED_TABLES` in `src/server/features/every-app-transfer/protocol.ts`.
- [x] T128 [US8] Add one invariant test in `src/server/features/traffic/services/botHitIngest.test.ts`:
  - An unknown token returns 401 without a site lookup by raw token.
  - A spoofed GPTBot from a non-OpenAI IP is stored with `verified=0` and excluded from the totals.
  - No IP address is persisted in any column.
  - A foreign host is ignored.
- [x] T129 [US8] Add `channel: "ai_assistants"` to `Ga4Channel` with a `sessionSource` filter over `AI_REFERRER_HOSTS` in `src/server/features/ga4/services/Ga4ReportDefinitions.ts`. Implement `getAiReferralOverview(projectId, from, to)` in `src/server/features/traffic/services/TrafficService.ts`, which calls `Ga4ReportingService.runReport` for `traffic_acquisition` (source_medium), `landing_pages` and `key_events` with `comparePreviousPeriod`. It returns `null` when GA4 isn't connected.
- [x] T130 [US8] Implement the rest of `src/server/features/traffic/services/TrafficService.ts`:
  - `getSetup` and `connect`: mint `osb_` + 32 random bytes, store only the hash and the last 4 characters, and return the token once along with snippets for Cloudflare Logpush, a Cloudflare Worker, Node/Express, PHP and nginx.
  - `rotateToken` and `disconnect`.
  - `getOverview`: latest AI visit, platform share, visits over time vs the previous period, insights (change vs previous period, top platform share, assistant-fetched pages), the GA4 block, and `dataUntil` = the last full UTC day.
  - `getAiTraffic`, `getSeoCrawlers` and `getLogs` (cursor pagination).
  - `syncSitemap`: SSRF-safe fetch through discovery, replacing `traffic_sitemap_urls`.
  - `getSitemapCoverage`.
- [x] T131 [US8] Register in the T012 daily maintenance hook: `refreshBotIpRanges`, `purgeHitsOlderThan(30 days)` and the sitemap sync for connected sites (`src/server.ts`).
- [x] T132 [US8] Add the server functions in `src/serverFunctions/traffic.ts`: `getTrafficSetup`, `connectTrafficSite`, `rotateTrafficToken`, `disconnectTrafficSite`, `getTrafficOverview`, `getAiTraffic`, `getSeoCrawlerTraffic`, `getTrafficLogs`, `syncTrafficSitemap` and `getSitemapCoverage`.
- [x] T133 [P] [US8] Add the routes `src/routes/_app/p/$projectId/traffic.tsx` (layout with a "Live" badge when `last_hit_at` is under 24 hours old, date range and bot/model filters, tabs) and the child routes `traffic/index.tsx` (Overview), `traffic/ai.tsx`, `traffic/seo.tsx`, `traffic/logs.tsx` and `traffic/settings.tsx`. Add a nav entry under "My Site".
- [x] T134 [P] [US8] Build `src/client/features/traffic/TrafficOverview.tsx`: latest AI visit card; platform share donut; insights list; visits-over-time chart with a Compare/Off toggle (total, peak day, previous); and the GA4 cards (AI referral sessions, engaged sessions, engagement rate, average session duration, key events, referral sources, top landing pages), with a "connect Google Analytics" prompt when GA4 is missing.
- [x] T135 [P] [US8] Build `src/client/features/traffic/AiTrafficTab.tsx`: KPI cards (total AI visits, unique pages, estimated citations from ChatGPT-User unique pages, average visits per day with peak); a breakdown chart by type or company; recent visits; platform table; top pages; and the ChatGPT signals section (potential mentions, unique pages, a fetched-pages table with path filter and CSV).
- [x] T136 [P] [US8] Build `src/client/features/traffic/CrawlHealth.tsx`, shared by the AI and SEO tabs: 2xx/3xx/4xx/5xx counters; rate cards with OK or warning badges (5xx > 1%, 4xx > 5% or 3xx > 10% warn); a problem table with 4xx/5xx/3xx tabs (bot, path, status, redirect target, visits, average response, last seen) and CSV export.
- [x] T137 [P] [US8] Build `src/client/features/traffic/SeoCrawlersTab.tsx` (a GSC property picker reusing the existing integration, SEO crawler KPIs, most active crawlers, `CrawlHealth`) and `src/client/features/traffic/SitemapCoverage.tsx` (Export CSV, Sync and Remove actions; the sitemap URL and last sync time; totals for recent, stale and never visited; URL search; status, period and bot filters; and the URL table).
- [x] T138 [P] [US8] Build `src/client/features/traffic/TrafficLogs.tsx` (a paginated table of raw hits with a verified badge) and `src/client/features/traffic/TrafficSettings.tsx` (connection method picker, one-time token reveal with copy, setup snippets per method, a Cloudflare Access bypass note on self-host, rotate and disconnect).
- [x] T139 [US8] Add the MCP tool `get_ai_traffic` in `src/server/mcp/tools/get-ai-traffic.ts` (`from, to, view: 'overview'|'ai'|'seo'|'sitemap'`; readOnly), register it, and bump the plugin versions.
- [x] T140 [US8] Write the user-facing setup guide `docs/AI_TRAFFIC_SETUP.md` (Cloudflare Logpush HTTP destination with Authorization header, the Worker, Node, PHP and nginx snippets, the Access bypass for `/api/bot-hits`, and the privacy note that IPs are used for verification and never stored), and link it from the Settings tab.

**Checkpoint**: US8 works on its own once a site is connected.

---

## Phase 11: User Story 9 - Ads in AI answers (Priority: P3)

**Goal**: Record sponsored placements next to tracked answers, and show monetized prompts, advertisers, creatives, new advertisers and insights, labelling engines that aren't collected.

**Independent Test**: With ad tracking enabled, a Google AI Overview run that returned paid items lists the advertisers. Selecting ChatGPT shows "not collected". With no ads, the "N of N prompts still free" insight appears (quickstart.md § US9).

### Implementation for User Story 9

- [x] T141 [P] [US9] Add additive columns `ai_trackers.track_ads` (integer bool, default false) and `ai_observations.ads_collected` (integer bool, nullable: "NULL = not collected, 0 = none found, 1 = found"). Add the `ai_sponsored_placements` table to `src/db/ai-visibility.schema.ts` and `src/db/pg/ai-visibility.schema.ts`: `id`, `observation_id` FK cascade, `advertiser_domain` "normalized registrable domain", `advertiser_name` null, `title` null, `url` null, `kind` enum `text_ad | shopping | sponsored_answer`, `position`. Generate both migrations.
- [x] T142 [P] [US9] Add `trackAds: boolean` to `aiTrackerPatchSchema` and an `aiAdsInputSchema` (`projectId, engine, from, to`) in `src/types/schemas/ai-visibility.ts`.
- [x] T143 [US9] Implement `parseSponsored(raw, engine)` in `src/server/features/ai-visibility/providers/dataforseoSponsored.ts`. For `google_ai_overview` and `google_ai_mode` it reads the organic `paid` items and `ai_overview_shopping`/shopping items from the payload that is already fetched, and returns `{ placements[] }`. Every other engine returns `null`. Use the registrable-domain helper already used for matching.
- [x] T144 [US9] Hook `parseSponsored` into `saveAiOutcome` / `saveAiAnswer` in `src/server/features/ai-visibility/services/aiVisibilityCollection.ts` / `aiVisibilityStorage.ts` when `tracker.trackAds`. Set `ads_collected` (NULL when the parser returns null) and insert placements in the same batch as the answer.
- [x] T145 [US9] Implement `src/server/features/ai-visibility/services/aiAds.ts`, `getAiAds(projectId, engine, from, to)`:
  - `collected` is true when any observation in the window has non-null `ads_collected`.
  - Monetized prompts as `{ n, total }`.
  - Distinct advertisers.
  - Active creatives as distinct `(advertiser_domain, title, url)`, with the delta vs the previous window.
  - New advertisers: `MIN(collected_at)` falls in the window.
  - Insights, for example "N of N prompts still have no ads; the most free prompts are in group X (k of m)", with prompt ids for the link.
  - Placements.
- [x] T146 [US9] Add one invariant test in `src/server/features/ai-visibility/services/aiAds.test.ts`: an engine with only NULL `ads_collected` returns `collected:false` (not zero), and an advertiser first seen inside the window counts as new while one seen earlier does not.
- [x] T147 [US9] Add the server function `getAiAds` in `src/serverFunctions/aiAds.ts`, and allow `trackAds` through the tracker patch in `src/server/features/ai-visibility/services/aiVisibilityConfiguration.ts`.
- [x] T148 [P] [US9] Add the route `src/routes/_app/p/$projectId/ai-ads.tsx` (engine select, defaulting to an ad-capable engine; date range) and a nav entry under "AI Visibility". Add a "Track ads" toggle to `src/client/features/ai-visibility/TrackerTrackingFields.tsx`.
- [x] T149 [P] [US9] Build `src/client/features/ai-ads/AiAdsPage.tsx`: insight cards (opportunity chip, text, "Show free prompts" link to Prompt Intelligence filtered to those prompts); KPI strip (monetized prompts with % of set, advertisers, active creatives with ±delta, new advertisers); the empty state ("no ads in this period … tracking starts when enabled; earlier runs cannot be reconstructed"); the "not collected for this engine" state; and the placements table with `ExportMenu`.
- [x] T150 [US9] Enable the `sponsor` rule in `src/server/features/content/services/contentRecommendations.ts`: prompts with no ads in an engine that collects them. It is informational only, with no purchase flow (FR-095).
- [x] T151 [US9] Add the MCP tool `get_ai_ads` in `src/server/mcp/tools/get-ai-ads.ts`, register it, and bump the plugin versions.

**Checkpoint**: All nine stories work on their own.

---

## Phase 12: Polish & Cross-Cutting Concerns

- [x] T152 [P] Write the maintainer design record `docs/maintainers/specs/0023-ai-visibility-growth-suite.md`: what each capability does, how it works at design level, and the alternatives considered (from research.md). Per AGENTS.md it must not include line numbers, migration mechanics, test plans or costs.
- [x] T153 [P] Update the OpenRouter provider `why` text and `features.model` in `everyapp.config.ts` to list the new LLM-backed features: mention assessment, prompt classification, brand analysis, knowledge tagging and article generation.
- [x] T154 [P] Add user-facing docs pages under `web/content/docs/` for readiness audits, the schema loop, prompt intelligence, brand analysis, the knowledge base, the content studio, AI traffic and AI ads. Load the `openseo-review-web-content` skill.
  - The content studio page is left to T350: only the US7 backend had merged when these pages were written.
- [x] T155 Run the review in `docs/maintainers/review-guidelines.md` over the whole set: tenant scoping on every new repository, dual-dialect parity, billing seams (no paid call without admission, allowance claims released on failure), SSRF on every fetch, and the public ingest route. Use the `merge-ready` skill per PR.
- [x] T156 Run the `verify-local-mcp` skill against all new tools (ergonomics, output sizes, async flows for `run_*` and `generate_article`).
  - All 28 growth tools passed a curl smoke (happy path plus one edge each) and two headless consumer probes. Local workflows were broken by a step-wrapper RPC bug (fixed in #65). Text output, error copy and the `list_knowledge` trash listing were fixed. LLM-backed jobs could only be checked on their failure path, because the local OpenRouter key could not run inference. Follow-ups: T550–T557.
- [ ] T157 Run every quickstart.md section end to end in `pnpm dev` and in `pnpm dev:everyapp`. Capture the UI states with the `review-ui-states` skill. Also check the plan's performance targets on seeded data:
  - AI Visibility metrics render within 2 s for 90 days × 200 prompts × 6 engines. Use `EXPLAIN QUERY PLAN` on SQLite and `EXPLAIN` on Postgres to confirm the T020 query uses `ai_runs_project_created_idx`.
  - A 5,000-event ingest request completes within the Worker CPU limit.
  - A 5-URL readiness audit completes in under 60 s.
- [x] T158 Run `pnpm ci:check` and fix any knip, lint, format or type failures. Confirm that the three plugin.json versions are equal and newer than `origin/main`.

---

## Dependencies & Execution Order

### Phase dependencies

- **Phase 1 (Setup)** has no dependencies.
- **Phase 2 (Foundational)** depends on Phase 1 and blocks US2–US8.
- **US1 (Phase 3)** depends only on Phase 1 (T001, T005) and can run in parallel with Phase 2.
- **US2 (Phase 4)** depends on Phase 2.
- **US4 (Phase 5)** depends on Phase 2 (workflow). It uses US1 metrics for its columns and shows "—" if US1 isn't merged.
- **US3 (Phase 6)** depends on Phase 2 and on T038 (JSON-LD extract) from US2.
- **US6 (Phase 7)** depends on Phase 2 and on T075 (profile form) from US3.
- **US5 (Phase 8)** depends on Phase 2 and on US1 (sentiment via `ai_match_assessments`). It optionally uses US6 excerpts.
- **US7 (Phase 9)** depends on US4 (priorities), US6 (knowledge) and US5 (T110). It reuses the US2 checks for optimize.
- **US8 (Phase 10)** depends on Phase 2 (T004 bot catalog, T012 daily hook).
- **US9 (Phase 11)** depends on US1 (it shares the collection pipeline). T150 depends on US7.
- **Polish (Phase 12)** depends on the stories it covers.

### Story graph

```text
Setup ─┬─► US1 ──────────────┬─► US5 ─┐
       │                     └─► US9 ─┤ (T150)
       └─► Foundational ─┬─► US2 ─► US3 ─► US6 ─┤
                         ├─► US4 ───────────────┼─► US7
                         └─► US8                │
                                                └─► Polish
```

### Within each story

Schema and migration → Zod schemas → lib/pure functions → repository → service and job handler → invariant test → server functions → route and nav → UI components → MCP tool and plugin bump.

## Parallel Execution Examples

- **Phase 1**: T001–T005 all touch different files and can run in parallel.
- **US1**: T015 and T016 run in parallel. After T021, T026–T029 run in parallel, and T031 and T032 run in parallel.
- **US2**: T034, T035 and T036 run in parallel. After T043, T044, T045 and T046 run in parallel.
- **US3**: T061–T065 run in parallel. After T071, T072–T075 run in parallel.
- **US6**: T078, T079 and T080 run in parallel. After T086, T087–T090 run in parallel.
- **US8**: T121, T122 and T123 run in parallel. After T132, T133–T138 run in parallel.
- **Across stories**: once Phase 2 is merged, US2, US4 and US8 can be built in separate worktrees at the same time (the `speckit-tasks-agent-orchestrator` skill). US1 can run alongside Phase 2.

## Implementation Strategy

### MVP first

1. Phase 1 (Setup).
2. US1 (Phase 3), which needs no foundational work. **Stop and validate** against quickstart § US1. Ship: existing users immediately get richer metrics.
3. Phase 2 plus US2: the second P1 slice gives new users a day-one result.

### Incremental delivery

Ship one PR per story in this order: US1 → (Foundational + US2) → US4 → US3 → US6 → US5 → US7 → US8 → US9. Validate each against its quickstart section, then run `merge-ready`. Every PR that adds MCP tools carries exactly one plugin patch bump.

### Team parallelism

After Foundational: developer A takes US2 → US3 → US6, developer B takes US4 → US5 → US7, developer C takes US8 → US9. Shared files (`src/db/schema.ts` barrels, `src/server/mcp/server.ts`, `GrowthJobWorkflow.ts` switch, `items.ts`, plugin.json) are append-only edits. Resolve migration-number conflicts by regenerating them on rebase.

## Notes

- [P] means different files and no dependency on an incomplete task.
- Commit after each task or logical group. Each story phase is one PR.
- Treat every LLM input built from answers, documents or pages as untrusted data inside the prompt.
- Avoid count-then-act admission, ORM chain mocks, exports made only for tests, and relations stored in JSON.

---

## Phase 13: Follow-ups

- [x] T200 [US2] Each story that starts `GrowthJobWorkflow` jobs must terminate its active instances on account deletion, the way `LOCAL_RANK_WORKFLOW` instances are terminated in `src/server/account-deletion/storage.ts`.
- [x] T201 [US2] Regenerate `src/worker-configuration.d.ts` with `pnpm cf-typegen` in a dedicated PR. The committed file is stale (older workerd, no `LOCAL_RANK_WORKFLOW`), so T010 declared `GROWTH_JOB_WORKFLOW` by hand in `src/env.d.ts` instead.
- [x] T202 [US6] Move `createAiVisibilityTestDb` from `src/server/features/ai-visibility/aiVisibilityTestDb.ts` to `src/db/` as a general in-memory test DB, since `src/server/billing/allowances.test.ts` and later stories use it outside AI visibility.
- [x] T210 [US1] Add optional Visits/DR columns to the sources view behind an explicit, estimated, paid "Load Visits & DR" action (DataForSEO bulk ranks + bulk traffic estimation, cached), never on a plain read, in `src/server/features/ai-visibility/services/aiVisibilityResults.ts` and `src/client/features/ai-visibility/CitationsTab.tsx`
- [ ] T211 [US1] Replace the equal engine weights with usage-based weights once comparable, dated public figures exist for every engine (Claude has no confirmed count; ChatGPT reports weekly users, others monthly) in `src/shared/ai-engine-weights.ts`
- [x] T212 [US1] Run a second `assess-mentions` pass after the late-read loop so answers that arrive after `finalize` are assessed too, in `src/server/workflows/AiVisibilityWorkflow.ts`
- [x] T213 [US1] Expose `get_ai_visibility_metrics` to the SAM chat agent next to the trend tool in `src/server/features/sam/samChatTools.ts`
- [x] T214 [US1] Add a per-tracker toggle to turn mention assessment off (plan.md cost risk) in `src/server/features/ai-visibility/services/aiMentionAssessment.ts` and the tracker settings UI
- [x] T220 [US2] Decide whether `run_ai_readiness_audit` and `get_ai_readiness_audit` belong in the in-app chat tool subset (`src/server/features/sam/samChatTools.ts`) and in `deploy/chatgpt-app-submission.json`, and add them if so.
  - Decided: yes. Both tools are in the in-app chat subset and the ChatGPT app submission.
- [x] T221 [US2] Pages that build their content with JavaScript are saved as "could not be checked" (no allowance used) in `src/server/features/readiness/services/readinessAuditJob.ts`. Consider rendering them (research R7 allows paid rendering) so SPA sites can be audited.
- [x] T330 [US3] Render JavaScript-shell pages in the schema check too, reusing the readiness render step (free fetch step, then a single-attempt paid `render-${i}` step with a rendering credit hold), in `src/server/features/schema-markup/services/schemaCheckJob.ts`. Not done in T221: it needs `customer` threaded into the job and the render helper moved to a shared module, and site mode can render up to 50 pages per check.
- [x] T222 [US2] Drop the now-obsolete `@public` knip tags on exports that readiness calls (`getAllowanceUsage` in `src/server/billing/allowances.ts`, `startGrowthJob` in `src/server/workflows/growthJobs.ts`, `AI_CRAWL_CHECK_BOTS` in `src/shared/ai-bots.ts`).
- [ ] T280 [US8] Confirm under `pnpm dev:everyapp` that the Every App Gateway forwards the `Authorization` header on the `public` route `/api/bot-hits` (`src/server.ts` `handleEveryAppRequest`); the Gateway source wasn't available to check.
- [x] T281 [US8] Switch the Applebot and AhrefsBot entries in `src/shared/ai-bots.ts` from `rdns` to their published IP-range JSON, so they aren't capped by the 40-lookup reverse-DNS budget per ingest request in `src/server/lib/bot-verification.ts`.
- [x] T282 [US8] The daily sitemap sync in `TrafficService.syncDueSitemaps` (`src/server/features/traffic/services/TrafficService.ts`) handles 25 sites per day; move it to a queue or the growth job workflow if hosted installs lag.
- [x] T283 [US8] Also read the redirect target from Cloudflare custom-field `ResponseHeaders.location` (not only `EdgeResponseHeaders.location`) in `src/server/features/traffic/services/botHitIngest.ts`, and update `contracts/bot-hits-ingest.md`.
- [x] T284 [US8] Decide how bots with no published verification (`verification.kind: 'none'` in `src/shared/ai-bots.ts`: Claude-User, Claude-SearchBot, ClaudeBot, CCBot, Bytespider, Meta-ExternalAgent, DuckAssistBot, Google-Extended, Applebot-Extended) count in the traffic views. Today they are stored with `verified=0` per the contract and so never reach any total in `src/server/features/traffic/repositories/TrafficAggregatesRepository.ts`. Options: (a) keep as is; (b) count rows where `verified = 1 OR bot_id IN (unverifiable ids)` and label them "unverifiable" in the UI; (c) add a third `verification` state column.
  - Decided: option (b). Read-side totals count `verified = 1 OR bot_id IN UNVERIFIABLE_BOT_IDS` (derived from the catalog's `verification.kind: 'none'`, no new column). The UI labels these bots "Unverifiable", and Total visits notes their share. Spoofed hits (a bot that has a verification method and fails it) stay excluded. Sitemap coverage's last visit uses the same rule.
- [x] T230 [US4] Let users set a priority or funnel stage on prompts that have no AI rating yet (self-hosted without an OpenRouter key can never rate, so US7 gets no priorities): make the rating columns nullable or store overrides apart, in `src/db/ai-visibility.schema.ts` and `src/server/features/prompt-intelligence/services/PromptIntelligenceService.ts`
- [x] T231 [US4] Start prompt classification for prompts seeded outside `saveTracker` (website tracking setup and the prompt research workflow), and add a "Rate now" action for prompts left awaiting (for example after credits ran out), in `src/server/features/ai-visibility/services/websiteTrackingSetup.ts` and `src/client/features/prompt-intelligence/PromptIntelligencePage.tsx`
- [x] T232 [US4] Cover `promptClassification` jobs in the account-deletion termination of `GROWTH_JOB_WORKFLOW` instances (T200 only collects readiness audit ids). Classification instance ids are random uuids with no status row; either record them or accept that a running job finds no prompts once the project cascades away, in `src/server/account-deletion/AccountDeletionRepository.ts`
- [x] T240 [US3] Decide whether `check_schema_markup`, `get_schema_recommendations` and `generate_schema_markup` belong in the in-app chat tool subset (`src/server/features/sam/samChatTools.ts`) and in `deploy/chatgpt-app-submission.json`, and add them if so.
  - Decided: yes. All three schema tools are in the in-app chat subset and the ChatGPT app submission.
- [x] T241 [US3] Site-wide Organization/WebSite recommendations are raised for any checked domain and generated from the project's own profile. Decide whether to raise them only for the project's domain, in `src/server/features/schema-markup/services/schemaCheckJob.ts`.
  - Decided: Organization/WebSite recommendations are raised only when the checked domain is the project's domain or a subdomain of it (reusing `ownedAiDomain`). Other domains still get page findings.
- [x] T242 [US3] A page-mode re-check of a deep page judges a site-wide recommendation against that page alone, so markup deployed only on the home page bounces back to `deploy`. Re-check site-wide recommendations against the domain's home page too, in `src/server/features/schema-markup/services/schemaCheckJob.ts`.
- [x] T243 [US3] Link the US2 readiness fix text for failed JSON-LD checks (Organization, Breadcrumb, FAQ, HowTo) to the schema page, in `src/server/lib/readiness/checks.ts` and `src/client/features/readiness/ReadinessResultsTable.tsx`.
- [ ] T290 [US9] Check one real DataForSEO `google/organic` and `google/ai_mode` payload for the `paid`, `shopping` and `ai_overview_shopping` item fields (`url`, `domain`, `source`, `seller`) that `parseSponsored` reads in `src/server/features/ai-visibility/providers/dataforseoSponsored.ts`; no fixture in the repo has `paid` or `shopping` items, and AI Mode shopping cards may only link to google.com, so AI Mode may record "collected, none found".
- [x] T291 [US9] Point the "Show free prompts" links in `src/client/features/ai-ads/AiAdsPage.tsx` at Prompt Intelligence filtered to those prompts, via a `promptIds` search param on `src/routes/_app/p/$projectId/prompt-intelligence.tsx`.
- [ ] T292 [US9] Re-check whether DataForSEO exposes ad blocks for ChatGPT, Gemini or Perplexity answers (research R17), and extend `AI_AD_ENGINES` in `src/shared/ai-visibility.ts` and `parseSponsored` if so.
- [x] T260 [US5] Feed knowledge-base excerpts into the gap explanations: US6 merged without an excerpt lookup (`KnowledgeService` in `src/server/features/knowledge/services/KnowledgeService.ts` has no read-by-topic API), so add one there (for example, live documents of the catalog created for the topic by `createCatalogsFromTopics`, plus the shared base, capped by characters) and replace the `loadKnowledgeExcerpts` stub (returns `[]`) in `src/server/features/brand-analysis/services/brandAnalysisJob.ts` with it.
- [x] T261 [US5] A brand analysis whose workflow dies before its `fail` step leaves a `queued`/`running` row that blocks new runs through the one-active-run index. Add a stale-run takeover in `BrandAnalysisService.start` (like the stale blocker retry in `src/server/features/ai-visibility/services/aiVisibilityRuns.ts`), in `src/server/features/brand-analysis/services/BrandAnalysisService.ts`.
- [x] T262 [US5] Decide whether `run_brand_analysis` and `get_brand_analysis` belong in the in-app chat tool subset (`src/server/features/sam/samChatTools.ts`) and in `deploy/chatgpt-app-submission.json`, and add them if so.
  - Decided: yes. Both brand-analysis tools are in the in-app chat subset and the ChatGPT app submission.
- [x] T250 [US6] Point `src/server/features/ai-visibility/services/aiAds.test.ts` at `@/db/testDb` and delete the `createAiVisibilityTestDb` alias left at `src/server/features/ai-visibility/aiVisibilityTestDb.ts` once no open branch imports the old path.
- [x] T251 [US6] Cap the documents table in the `list_knowledge` MCP output (and say how many were left out) so large organizations don't get an oversized response, in `src/server/mcp/tools/knowledge-tools.ts`.
- [x] T252 [US6] HTML uploads lose their paragraph breaks because `analyzeHtml().bodyText` collapses whitespace; keep block-level line breaks for knowledge text so article excerpts stay readable, in `src/server/lib/knowledge/extractText.ts`.
- [x] T340 [US6] Verify the `knowledge_usage` character guard on real Postgres: the over-limit batch (NULL into the NOT NULL `chars` column) must roll back atomically, map to `ALLOWANCE_EXHAUSTED`, and admit exactly one of two concurrent uploads. If the trick is fragile on either dialect, replace it with a clearer failing statement that stays dual-dialect, in `src/server/features/knowledge/`.
  - Verified on Postgres 16 through `KnowledgeService` and the real `runBatch` transaction path, each concurrent call on its own connection, 10 rounds each. Results: an over-limit upload leaves no document, text or usage change and maps to `ALLOWANCE_EXHAUSTED` (Postgres reports 23502 on `knowledge_usage`); three concurrent uploads at limit − 1 document admit exactly one; four concurrent first uploads with no usage row yet admit only the three that fit; an over-limit restore keeps the document trashed. The CASE-to-NULL guard holds on both dialects, so it stays unchanged.
- [x] T341 [US6] URL knowledge documents lose paragraph breaks too: `readPages`/`htmlToText` in `src/server/lib/scrape.ts` collapses all whitespace. Keep block breaks for `KnowledgeService.addUrl` (for example through `analyzeHtml(..., { keepBlockBreaks: true })`) without changing the text the onboarding and chat agents get.
- [x] T270 [US7] Optimize items imported from a URL keep only plain text (`readPages` strips headings and lists), so their readiness baseline always fails `structure`. Keep block structure when importing (for example convert the fetched HTML to Markdown) in `src/server/features/content/services/ContentService.ts`.
- [x] T271 [US7] The optimize before/after readiness count covers only the checks a Markdown body decides (`structure`, `style`); the JSON-LD, crawl and authority checks need the live page. Decide whether to score the published page with all eight checks after publishing, in `src/server/features/content/services/contentReadiness.ts`.
- [x] T272 [US7] Store the prompt proposed for a title article and add "Accept": add it to tracking through the tracker patch and link `content_items.prompt_id` with a new `saveContentStep` step `prompt`, in `src/server/features/content/services/ContentService.ts` and `src/client/features/content/wizard/PromptStep.tsx`. Today the proposal lives only in the client cache.
- [x] T273 [US7] Link an optimize item to the item or prompt it revises, so the `optimize:<itemId>` recommendation closes once a revision exists and citations carry over, in `src/server/features/content/services/contentRecommendations.ts` and `ContentService.createItem`.
- [x] T274 [US6] Give `src/client/features/knowledge/KnowledgeTable.tsx` optional row selection and a material filter, and replace `src/client/features/content/wizard/KnowledgeSelectTable.tsx` with it.
- [x] T275 [US7] Store and show why an article generation failed (today only `generation_status = 'failed'`), in `src/server/features/content/services/articleGenerationJob.ts` and `src/client/features/content/wizard/ArticleStep.tsx`.
- [x] T276 [US7] Show the version history of an article and allow restoring a version; `ContentItemView.versions` is returned but only the latest body is shown, in `src/client/features/content/wizard/ArticleStep.tsx`.
- [ ] T277 [US7] Build the "Topic maps" tab on the content page (T115 placeholder, not rendered) once a client-side flag mechanism exists, in `src/routes/_app/p/$projectId/content.tsx`.
- [x] T278 [US7] Show the monthly `article` allowance (used / limit) before generating, like `BrandAnalysisHeader`, in `src/client/features/content/wizard/ArticleStep.tsx`.
- [x] T279 [US7] Add a server function and a "Write for this gap" action in `src/client/features/brand-analysis/ContextGapTable.tsx` that calls `BrandAnalysisService.createRecommendationFromGap` (T110 added the service method only), and invalidate the `["content", projectId]` query.
- [x] T350 [US7] Write the content studio docs page under `web/content/docs/` (T154) once the content studio UI is merged, describing only what the merged code does, and add it to `web/content/docs/meta.json`.
- [x] T351 [US2] The readiness "Q/A style" column shows 100 times the real share (a 50% page shows "5000%"): `questionRatio` is already 0 to 100 in `src/server/lib/readiness/checks.ts`, and `src/client/features/readiness/ReadinessResultsTable.tsx` multiplies it by 100 again for the cell and the export.
- [x] T352 [US8] The AI traffic Overview insight "AI visits are up N%" shows 100 times the change: `changePct` is already a percent in `src/server/features/traffic/services/trafficViews.ts`, and `src/client/features/traffic/TrafficOverview.tsx` multiplies it by 100.
- [x] T353 [US8] The Disconnect dialog in `src/client/features/traffic/TrafficSettings.tsx` says recorded hits "stay until they expire", but disconnecting deletes the site row and its hits, rollups and sitemap URLs cascade with it (`src/db/traffic.schema.ts`). Fix the copy (the docs already say disconnecting deletes the hits) or keep the data.
- [x] T354 [US1] The `get_ai_visibility_metrics` description says the Reach Index weights engines by users ("engines with more users count more"), but the weights are equal until T211; fix the wording in `src/server/mcp/tools/get-ai-visibility-metrics.ts`.
- [x] T380 [US7] An article whose GrowthJobWorkflow instance dies before its `fail` step stays `queued`/`running` for good: every retry throws CONFLICT, the client polls forever and the `article` allowance claim is never released. Add a stale-generation takeover like `takeOverStaleRun` in `BrandAnalysisService` (store the generation's instance id on the item, check `readWorkflowStatus`/`STUCK_RUN_AFTER_MS`), in `src/server/features/content/services/ContentService.ts` and `ContentRepository.claimGeneration`.
- [x] T381 [US6] A knowledge document stays `processing` for good when the ingest job fails outside the LLM try/catch (document read, `completeIngest`/`failIngest`, step timeout, dead instance); the page polls every 3s. Mark `processing` documents older than N minutes as failed (for example in the daily `purgeTrash` sweep), in `src/server/features/knowledge/services/knowledgeIngestJob.ts` and `KnowledgeService`.
- [x] T382 [US1] "Load Visits & DR" runs the bulk ranks and traffic estimation calls in one `Promise.all`; when the traffic call fails the ranks call is billed but nothing is cached, so each retry pays for ranks again. Cache whichever half succeeded (`Promise.allSettled`), in `src/server/features/ai-visibility/services/aiSourceMetrics.ts`.
- [x] T383 [US4] Two prompt-rating jobs can overlap (setup paths call `startPromptClassification` without the `hasRecentGrowthJob` check that `rateAwaitingPrompts` has) and bill the same batch twice. Blocking the second start would leave newly added prompts unrated because the running job planned its ids earlier; decide between re-planning per batch with a claim on the prompt rows or blocking and relying on "Rate now", in `src/server/features/prompt-intelligence/services/promptClassificationJob.ts`.
- [x] T384 [US1] Product decision: the `assess_mentions` migration defaults to `true`, so every existing tracker's scheduled runs started paying for mention assessment (about $0.0005 per answer) without opting in. Decide whether existing trackers should default to off, in `src/db/ai-visibility.schema.ts` (new migration only; never edit the merged one).
  - Decided: existing trackers are set to off by a new data-only migration (`drizzle/sqlite/0094_…`, `drizzle/pg/0072_…`). New trackers still default to on. Trackers whose owners deliberately turned it on after 0084 are switched off too, because the value doesn't record who set it.
- [x] T385 [US2] Redirect hops in `fetchRobotsTxt` (`src/server/lib/readiness/fetchPage.ts`) and `fetchFollowingRedirects` (`src/server/lib/audit/discovery.ts`, now also used by the traffic sitemap sync for user sitemap URLs and nested sitemap entries) are checked with `isCrawlableUrl` only, not `normalizeAndValidateStartUrl` (no DNS check). Workers' `global_fetch_strictly_public` and the Docker gateway still block private targets, so this is defence in depth; revalidate each followed hop with `normalizeAndValidateStartUrl`.
- [x] T386 Simplify: the billed structured LLM call (`withResearchAdmission` + `generateText(Output.object)` + `onStepFinish` → `requireOpenRouterCostUsd` → `billResearchSpend`) is copied in `articleGenerationJob.ts`, `brandAnalysisJob.ts`, `knowledgeIngestJob.ts`, `promptClassificationJob.ts` and `aiMentionAssessment.ts`, and `SINGLE_ATTEMPT`/`FREE_STEP` are redefined in 6–7 job files. Extract one shared helper next to `src/server/billing/researchSpend.ts` and shared step constants in `src/server/workflows/`.
  - Done as `billOpenRouterStep` in `src/server/billing/openRouterSpend.ts`, the shared billing `onStepFinish` (8 call sites, including `aiPromptResearch.ts` and `ContentService.ts`). Admission, model, token cap, timeout and failure handling stay at each call site because they differ, and two sites admit several calls at once. `SINGLE_ATTEMPT`/`FREE_STEP` now live in `src/server/workflows/stepConfigs.ts`; the article generate step keeps its 5-minute timeout as `GENERATE_STEP`.
- [x] T387 The new `src/server/lib/dataforseo/bulkDomainMetrics.ts` fetchers inherit the known `parseTaskItems` gap: a billed response that fails parsing throws a plain error, so the call is not metered. Fix together with the existing debt in `src/server/lib/dataforseo/envelope.ts` (throw `DataforseoChargedTaskError` with the billing metadata).
- [x] T388 [US8] `TrafficRepository.replaceSitemap` deletes and re-inserts a site's sitemap URLs outside one transaction, so a failure part-way leaves a partial sitemap until the next sync; build it with `runBatch` (chunked), in `src/server/features/traffic/repositories/TrafficRepository.ts`.
- [x] T389 Maintainer review: three growth features (brand analysis, articles, knowledge ingest) hit the same "Workflow died, status row stuck in queued/running/processing" bug. Proposed addition to `docs/maintainers/review-guidelines.md` under "Atomic multi-statement writes": "A status row that a Workflow moves out of a queued or running state needs a reconcile path (a stale takeover that reads the instance status, or a sweep), so a dead instance cannot block the user or hold an allowance forever."
- [x] T400 [US7] The public MCP tools reference does not list the content tools (`get_content_recommendations`, `generate_article`, `get_content_item`); add them, in `web/content/docs/mcp-tools.md`.
- [x] T401 [US7] The Brand analysis guide does not mention the "Write for this gap" action (T279) that turns a gap into a Write recommendation in the content studio; describe it in the gap table section, in `web/content/docs/brand-analysis.md`.
- [x] T430 Simplify: `RankCheckWorkflow.ts` (`FREE_STEP_CONFIG`) and `rankCheckPaths.ts` (`SINGLE_ATTEMPT_STEP_CONFIG`) hold copies of the step configs now shared in `src/server/workflows/stepConfigs.ts`; switch them over, in `src/server/workflows/`.
- [x] T490 [US5] Persist whether a brand analysis run actually audited consistency (the job skips the audit silently when credits run out or the project has no context/profile sections, so the list reads "No contradictions found"); add a column on `brand_analysis_runs` and use it in `src/client/features/brand-analysis/ConsistencyAuditList.tsx` (T445 covers only the brand-mentioned half)
- [x] T491 [US2] Readiness and schema history search and export cover only the pages already loaded (T475 paging); add a server-side URL filter to `listAudits`/`listChecks` if users with long histories need it, in `src/server/features/readiness/services/ReadinessService.ts` and `src/server/features/schema-markup/services/SchemaMarkupService.ts`
- [ ] T560 [US7] SAM chat shows only "SAM stopped before finishing this reply" when OpenRouter refuses the key; surface the `OPENROUTER_AUTH_FAILED` copy (T551) from the turn error, in `src/client/features/sam/SamConversation.tsx` and the chat agent's `onChatError`
- [ ] T561 [US1] AI Overview citations that are opaque `google.com/goto` tokens are now dropped (T554); resolve them during collection with DataForSEO's free goto converter (`resolveGotoUrls` in `src/server/lib/dataforseo/appendix.ts`, as `RankCheckWorkflow` does) so those citations are credited to the real page, in `src/server/features/ai-visibility/providers/dataforseoEvidence.ts`

## Phase 14: Convergence

- [x] T431 Aggregate AI visibility sources over every run in the selected period (SQL aggregation like `aiVisibilityMetricsRepository.ts`, not the 50-run `listRunsInWindow` cap), and show any truncation, in `src/server/features/ai-visibility/services/aiVisibilityResults.ts` and `src/client/features/ai-visibility/CitationsTab.tsx` per US1/AC5, FR-014 (partial)
- [x] T432 Send a real window for the Answers "All available history" preset (tracker creation to today, as `VisibilityOverview.tsx` does) and aggregate answers past the 50-run cap, in `src/client/features/ai-visibility/AnswersTab.tsx` and `src/server/features/ai-visibility/services/aiVisibilityResults.ts` per US1/AC4, FR-013 (partial)
- [x] T433 Add search, a sort control and `ExportMenu` (CSV) to the answers list in `src/client/features/ai-visibility/AnswersTab.tsx` per FR-004, FR-013 (partial)
- [x] T434 Add path/bot search, sortable columns and CSV export to the traffic logs in `src/client/features/traffic/TrafficLogs.tsx` per FR-004, T138 (missing)
- [x] T435 Link each consistency-audit statement to its answer (add `promptId` in `BrandAnalysisRepository.listStatements` and a link like `GapEvidenceSheet`), in `src/client/features/brand-analysis/ConsistencyAuditList.tsx` per US5/AC3, FR-053 (partial)
- [x] T436 Discover site-mode schema-check pages with `discoverSitemapEntries` (nested sitemap indexes) from `src/server/lib/audit/discovery.ts`, plus a bounded link-crawl fallback when no sitemap exists, in `src/server/features/schema-markup/services/schemaCheckJob.ts` per US3/AC4, FR-030 (partial)
- [x] T437 Treat Answers `brand === "any"` with no sentiment as no filter (today it hides answers that mention no tracked brand), in `src/server/features/ai-visibility/services/aiVisibilityResults.ts` per FR-013 (contradicts)
- [x] T438 Show reach index, average position, citation rate and sentiment per engine and per group (already returned by `loadAiVisibilityMetrics`) in `src/client/features/ai-visibility/VisibilityByEngineChart.tsx` and `VisibilityByGroupTable.tsx` per FR-010, US1 independent test (partial)
- [x] T439 Surface citation quality: a split in `src/server/features/ai-visibility/services/aiVisibilityMetrics.ts` and a per-answer badge in `src/client/features/ai-visibility/AnswersTab.tsx` per FR-011 (partial)
- [x] T440 Return biggest-movers ineligible with a reason when the previous window has no finished runs, and exclude or neutrally style zero-delta rows, in `src/server/features/ai-visibility/services/aiVisibilityMetrics.ts` and `src/client/features/ai-visibility/BiggestMovers.tsx` per US1/AC3, FR-012 (partial)
- [x] T441 Render a prompts link for the `new_advertisers` insight in `src/client/features/ai-ads/AiAdsPage.tsx` per FR-091 (partial)
- [x] T442 Compute and show group health, dominant fit and dominant funnel stage on topic rows in `src/client/features/prompt-intelligence/promptIntelligenceRows.ts` and `usePromptIntelligenceColumns.tsx` per US4 story, T059 (partial)
- [x] T443 Pass the tracker `languageCode` to the gap-explanation and consistency-audit LLM calls in `src/server/features/brand-analysis/services/brandAnalysisJob.ts` per spec Edge Cases (tracker language) (missing)
- [x] T444 Disable "Run analysis" and explain the missing AI model key up front when OpenRouter access is absent, keeping saved runs readable, in `src/client/features/brand-analysis/BrandAnalysisHeader.tsx` per T099, FR-005 (partial)
- [x] T445 Return an explicit own-mention/audited flag from `BrandAnalysisService.get` and use it for the consistency card and list empty states instead of `sentimentTrend.length`, in `src/client/features/brand-analysis/` per US5/AC4 (partial)
- [x] T446 Render consistency-audit statements with `DataTable`, search, sorting and `ExportMenu` in `src/client/features/brand-analysis/ConsistencyAuditList.tsx` per FR-004 (missing)
- [x] T447 Expose the article generation credit estimate on `ContentItemView`, show it next to Generate in `src/client/features/content/wizard/ArticleStep.tsx`, and return it from the `generate_article` MCP tool per FR-003, contracts/server-functions.md (partial)
- [x] T448 Run the key, credit and allowance pre-checks before creating the content item (or delete it on refusal) so a refused `generate_article` leaves no orphan brief, in `src/server/mcp/tools/content-tools.ts` per FR-006, FR-003 (partial)
- [x] T449 Add a content studio section (what it does, design, alternatives from research R16) and drop the "described separately" note in `docs/maintainers/specs/0023-ai-visibility-growth-suite.md` per T152 (partial)
- [x] T450 Add URL/domain search and sortable columns to the sources table in `src/client/features/ai-visibility/SourcesTable.tsx` / `CitationsTab.tsx` per FR-004, FR-014 (partial)
- [x] T451 Add search, sortable metric columns and `ExportMenu` to `src/client/features/ai-visibility/VisibilityByGroupTable.tsx` per FR-004, T028 (missing)
- [x] T452 Add a URL search to the readiness results table in `src/client/features/readiness/ReadinessResultsTable.tsx` per FR-004 (partial)
- [x] T453 Add search and `ExportMenu` to `src/client/features/schema-markup/SchemaRecommendations.tsx` per FR-004, T074 (partial)
- [x] T454 Add search and export to the platform, top-pages and recent-visits tables, and sorting to recent visits, in `src/client/features/traffic/AiTrafficTab.tsx` per FR-004, T135 (partial)
- [x] T455 Make the path, lastmod, last-visit and status columns sortable in `src/client/features/traffic/SitemapCoverage.tsx` per FR-004, FR-084 (partial)
- [x] T456 Honour `Idempotency-Key` (short-TTL KV key scoped to the site) in `src/server/features/traffic/services/botHitIngest.ts` and send it from the snippets in `trafficSnippets.ts` per contract bot-hits-ingest.md § Errors (missing)
- [x] T457 When `lastHitAt` is older than ~24h, cap `dataUntil` at the last hit's day in `src/server/features/traffic/services/trafficViews.ts` and show a "no hits received since …" notice in `src/client/features/traffic/TrafficShell.tsx` per spec Edge Cases (connection removed) (partial)
- [x] T458 Add a top-pages table and a visits-over-time chart (from the returned `topPages`/`series`) to `src/client/features/traffic/SeoCrawlersTab.tsx` per FR-082, US8 story (partial)
- [x] T459 Add a stale-run reconcile for readiness audits and schema checks whose workflow died (fail pending rows, release their allowance claims), in `ReadinessService.ts`, `SchemaMarkupService.ts` or `src/server/maintenance/dailyMaintenance.ts` per data-model US2 state machine, edge cases (missing)
- [x] T460 Decide whether a Google SERP with paid items but no AI answer counts as a monetized prompt; if not, filter on answered observations in `src/server/features/ai-visibility/repositories/aiAdsRepository.ts` per FR-090 (contradicts)
  - Decision: no. Per FR-090 ("alongside tracked prompt answers"), only collections with an AI answer count, including for the first-seen date of an advertiser.
- [x] T461 Show the brand's rank among tracked brands for the period in `src/client/features/ai-visibility/VisibilityMetricCards.tsx` per US1/AC1 (partial)
- [x] T462 Show the filtered competitor's mention and sentiment (not the own brand's) on answer rows when a competitor is selected, in `src/client/features/ai-visibility/AnswersTab.tsx` per FR-013 (partial)
- [x] T463 Update the `getAiAnswers`/`getAiSources` rows in `specs/001-ai-visibility-growth-suite/contracts/server-functions.md` to the real names (`getAiVisibilityResults`/`getAiVisibilitySources`) and POST method per contracts/server-functions.md (contradicts)
- [x] T464 Stop printing the raw section key after the "Conflicts with" label in `src/client/features/brand-analysis/ConsistencyAuditList.tsx` per FR-053 (partial)
- [x] T465 Fall back to the topic's sample observation ids when the model returns no valid evidence ids, in `src/server/features/brand-analysis/services/brandAnalysisJob.ts` per FR-052 (partial)
- [x] T466 Add copy and download actions for the article body (without `<mark data-unverified>` tags) in `src/client/features/content/wizard/ArticleStep.tsx` per spec Assumptions (publish by copy/download) (missing)
- [x] T467 Add a path/bot search to the crawl-health problem table in `src/client/features/traffic/CrawlHealth.tsx` per FR-004, T136 (partial)
- [x] T468 Add sort, search and export to the most-active crawlers table in `src/client/features/traffic/SeoCrawlersTab.tsx` per FR-004, T137 (missing)
- [x] T469 Add sort, search and export to the GA4 referral and landing-page tables in `src/client/features/traffic/AiReferralCards.tsx` per FR-004, FR-085 (missing)
- [x] T470 Add CSV export to the funnel matrix (`src/client/features/prompt-intelligence/FunnelMatrix.tsx`) and biggest movers (`src/client/features/ai-visibility/BiggestMovers.tsx`), or record both as FR-004-exempt summary widgets in this file per FR-004 (missing)
- [x] T471 Return `max(ts)` from `bot_hits` for ChatGPT-fetched pages in `TrafficAggregatesRepository.pageFetches` and show it as a time in `src/client/features/traffic/AssistantFetches.tsx` per FR-083, US8/AC4 (partial)
- [x] T472 Implement web-bot-auth signature verification for snippet hits that carry signature headers in `src/server/lib/bot-verification.ts`, or record the deviation in this file per T123, research R10 (partial)
  - DEVIATION: Neither ingest format (Cloudflare Logpush fields or the OpenSEO snippet JSON) carries the bot's `Signature`, `Signature-Input` or `Signature-Agent` headers, so there is nothing to verify. Web-bot-auth verification needs those signature fields added to the snippet event format first and is out of scope; bots whose catalog entry is `web_bot_auth` are stored with `verified=0`.
- [x] T473 Show the limit and reset date on `ALLOWANCE_EXHAUSTED` in the Add audit dialog, as `BrandAnalysisHeader` does, in `src/client/features/readiness/ReadinessPage.tsx` per US2/AC3 (partial)
- [x] T474 Store blocked or private URLs as `unreachable` results with the reason (claiming no unit) instead of rejecting the whole batch, in `ReadinessService.startAudit` and `SchemaMarkupService.startCheck` per spec Edge Cases (cannot be fetched) (partial)
- [x] T475 Add cursor paging to `listAudits`/`listChecks` and their history tables (`ReadinessHistory.tsx`, `SchemaHistory.tsx`) so every past audit can be reopened per FR-023, FR-033 (partial)
- [x] T476 Note the 30-day raw-hit window on the crawl-health problem table (or cap its range) in `src/client/features/traffic/CrawlHealth.tsx` per FR-082 (partial)
- [x] T477 Show the "data until" date (or the latest hit for raw logs) in `src/client/features/traffic/TrafficLogs.tsx` and `SitemapCoverage.tsx` per FR-086 (partial)
- [x] T520 [US8] Decide whether `get_ai_traffic` belongs in the in-app chat tool subset (`src/server/features/sam/samChatTools.ts`) and in `deploy/chatgpt-app-submission.json`, as was done for the readiness, schema and brand-analysis tools (T220/T240/T262). Today it is MCP-only. Done in T537/T538: added to both.
- [ ] T521 [US2] `get_ai_readiness_audit` and `get_schema_recommendations` declare `readOnlyHint: true`, but they mark dead background jobs as failed (`reconcileStaleAudits`, `reconcileStaleChecks`), the same pattern for which `get_audit_status` declares `readOnlyHint: false`. Align the annotations in `src/server/mcp/tools/ai-readiness-tools.ts`, `src/server/mcp/tools/schema-markup-tools.ts` and `deploy/chatgpt-app-submission.json`.
- [x] T550 [US5] Store a failure reason on brand analysis runs (like `content_items.generation_error`) and show it in `get_brand_analysis` and the app; today a failed run says only "failed" and still returns topic rows that look like results, in `src/server/features/brand-analysis/services/brandAnalysisJob.ts` and `src/server/mcp/tools/brand-analysis-tools.ts`
- [x] T551 [US7] Map OpenRouter auth refusals (401/403, e.g. a provisioning key used for inference) to a specific error code instead of `INTERNAL_ERROR` in article generation and knowledge tagging, so `get_content_item.generationError` and `list_knowledge` say the key was rejected, in `src/server/features/content/services/articleGenerationJob.ts` and `src/server/features/knowledge/services/knowledgeIngestJob.ts`
- [x] T552 [US7] Add a read-only `list_content_items` MCP tool (status, generation status, title, publication URL); today an agent can find an article id only through a recommendation, in `src/server/mcp/tools/content-tools.ts`
- [x] T553 [US1] When a project has only manual runs, `get_ai_visibility_results`/`get_ai_visibility_sources` default to `runId: null` with no rows and no hint; return the latest manual run id or a reason in the response, in `src/server/features/ai-visibility/services/aiVisibilityResults.ts`
- [x] T554 [US1] Resolve or flag Google redirect citations (`google.com/goto?...` in AI Overview sources) so they are not attributed to google.com with its Visits & DR, in `src/server/features/ai-visibility/services/aiVisibilityResults.ts`
- [x] T555 [US5] `run_brand_analysis` returns `estimatedCredits` and "about N credits" on self-hosted servers, where no credits are used; return null there as `generate_article` does, in `src/server/features/brand-analysis/services/BrandAnalysisService.ts`
- [x] T556 [US6] Add a way to retry tagging of a failed knowledge document (app and MCP); today the only recovery is deleting and re-adding it, in `src/server/features/knowledge/services/KnowledgeService.ts`
- [x] T557 [US4] `rate_prompts_now` and prompt saves report "a rating job already ran recently" while a crashed job's registry row is still recent; prompts then stay unrated with no hint about when rating can be retried, in `src/server/features/prompt-intelligence/services/promptClassificationJob.ts`

## Phase 15: MCP coverage

Every new tool wraps the service the app's server function already calls (no duplicated logic), follows `src/server/mcp/tools/submit-indexnow-urls.ts`, uses `withMcpProjectAuth`, declares correct readOnly/destructive/idempotent annotations, keeps a loose and compact output schema, and is registered in `registerOpenSeoTools` (`src/server/mcp/server.ts`). The traffic ingest token and site connection stay off MCP (secret), and knowledge files are not uploaded over MCP.

- [x] T530 [US3] Add `mark_schema_deployed` and `dismiss_schema_recommendation` MCP tools in `src/server/mcp/tools/schema-markup-tools.ts`
- [x] T531 [US7] Add content studio MCP tools `update_content_item` (save a new version body, or change status with a publication URL), `request_content_indexing`, `optimize_content` (create an optimize item from a URL or text, then generate) and `accept_proposed_prompt` in `src/server/mcp/tools/content-tools.ts`
- [x] T532 [US4] Add Prompt Intelligence MCP tools `manage_prompts` (archive, restore, delete; delete only archived prompts, reusing existing ai-visibility archive/restore tools where they already exist) and `rate_prompts_now` in `src/server/mcp/tools/prompt-intelligence-tools.ts`
- [x] T533 [US5] Add the `create_recommendation_from_gap` MCP tool in `src/server/mcp/tools/brand-analysis-tools.ts`
- [x] T534 [US6] Add the `manage_knowledge_catalogs` MCP tool (create, rename, move between the shared and project base, trash, restore) in `src/server/mcp/tools/knowledge-tools.ts`
- [x] T535 [US1] Add the paid `load_source_domain_metrics` MCP tool (Visits & DR): return the estimate first and run only with a `maxCostUsd` confirmation that covers it, as the app does, in `src/server/mcp/tools/ai-visibility-tools.ts`
- [x] T536 [US1] Expose `trackAds` and `assessMentions` on `save_ai_visibility_tracker` if missing, in `src/server/mcp/tools/ai-visibility-tools.ts` (already accepted through `aiTrackerPatchSchema`; the tool description now names them)
- [x] T537 Add the read-oriented and safe Prompt Intelligence, knowledge, content studio, AI traffic, AI ads and `get_ai_visibility_metrics` tools to the in-app chat subset in `src/server/features/sam/samChatTools.ts`
- [x] T538 Add the tools that fit the submission's rules (read-only, consent) to `deploy/chatgpt-app-submission.json`
- [x] T539 Document the new tools in `web/content/docs/mcp-tools.md`, update the Every App tool-count pin in `src/server/everyapp/tools.test.ts`, and bump all three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json` by one patch relative to `origin/main`
