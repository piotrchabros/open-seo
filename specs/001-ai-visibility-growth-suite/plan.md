# Implementation Plan: AI Visibility Growth Suite

**Branch**: `001-ai-visibility-growth-suite` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-ai-visibility-growth-suite/spec.md`

## Summary

This plan adds nine capabilities around OpenSEO's existing AI visibility tracker. Together they close the loop measure → diagnose → create → publish → index → re-measure:

1. Richer visibility metrics
2. AI-readiness page audit
3. Schema check, generate and deploy loop
4. Prompt intelligence
5. Brand analysis
6. Knowledge base and company profile
7. Content studio
8. AI and crawler traffic from log forwarding
9. Ads in AI answers

The technical approach reuses the stack that already exists:

- Stored answers (`ai_observations`, `ai_matches`, `ai_sources`)
- SSRF-safe fetching and `analyzeHtml`
- Project memory
- The OpenRouter structured-output path with credit admission
- IndexNow, GSC and GA4 services
- The TanStack server function → service → repository pattern

New pieces:

- A small set of normalized tables per story
- One multiplexed `GrowthJobWorkflow`
- An insert-first monthly allowance table
- A shared bot catalog
- A public, token-authenticated bot-hit ingest route

Delivery is one PR per story (research R1).

## Technical Context

**Language/Version**: TypeScript 5.x (strict), React 19

**Primary Dependencies**:
- TanStack Start, Router, Query, Table and Form
- Drizzle ORM
- `ai` v6 + `@openrouter/ai-sdk-provider`
- recharts 3 via shadcn on Base UI
- htmlparser2 and robots-parser
- New: `unpdf` and `fflate` (US6 only)

**Storage**:
- Cloudflare D1 (SQLite) and Postgres, kept in schema parity
- KV for the bot IP-range cache
- No new R2 usage

**Testing**: Vitest (node), `createAiVisibilityTestDb` (in-memory libsql with all migrations), and MCP output-schema contract tests

**Target Platform**: Cloudflare Workers (hosted, self-host Cloudflare, Every App) and the Docker standalone server (Postgres)

**Project Type**: Full-stack web application (single repo, `src/` with routes, client, server)

**Performance Goals**:
- Metric pages render within 2 s for 90 days × 200 prompts × 6 engines.
- The ingest route handles 5,000 events per request within the Worker CPU limit.
- A readiness audit of 5 URLs completes in under 60 s.

**Constraints**:
- Dual-dialect SQL with additive migrations only.
- Tenant scoping on every query.
- Insert-first admission for limits.
- Paid LLM work fails closed on hosted.
- SSRF rules for every user URL.
- No IP addresses stored.
- Docker runs only the 5-minute cron.

**Scale/Scope**:
- ~30 new tables over 9 PRs.
- ~45 server functions.
- ~17 MCP tools.
- ~7 new project pages: Readiness, Schema, Prompt Intelligence, Brand Analysis, Knowledge, Content, Traffic, Ads.
- 2 extended pages: AI Visibility overview and Sources/Answers.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

`.specify/memory/constitution.md` is still an unfilled template, so the gates below are the engineering principles in `AGENTS.md` and the invariants in `docs/maintainers/review-guidelines.md`.

| Gate | Pre-research | Post-design | Evidence |
|---|---|---|---|
| Simple, flat code; no speculative abstractions | PASS | PASS | No shared "growth core". Each story owns its service. The single workflow is shared only because each binding has a high wiring cost (R2). |
| Reuse existing helpers and libraries | PASS | PASS | Reuses analyzeHtml, url-policy, scrape, researchSpend, OpenRouter, IndexNow, GSC, GA4, DataTable, ExportMenu and summarizeAiBrands (R3, R6, R7, R13, R16) |
| Server function → service → repository | PASS | PASS | contracts/server-functions.md |
| Dual SQLite/Postgres compatibility | PASS | PASS | data-model.md uses only portable types, partial unique indexes and `ON CONFLICT DO UPDATE` |
| Normalized data, no relations hidden in JSON | PASS | PASS | Checks, materials, evidence, profile links and placements are child tables |
| Tenant scoping | PASS | PASS | `requireProjectContext` everywhere. Knowledge filters on `organization_id`. The ingest route authenticates with a hashed token. |
| Billing seams and abuse | PASS | PASS | `withResearchAdmission` + `billResearchSpend`, allowance claims (R4), rendering credit holds, and estimates before paid runs |
| SSRF handling | PASS | PASS | All fetches go through `normalizeAndValidateStartUrl`, `isCrawlableUrl` and `publicFetch` (R7) |
| Zod at trust boundaries | PASS | PASS | Server function validators, the ingest body parser, and LLM `Output.object` schemas |
| Every App: identity via the SDK; public routes are deliberate | PASS | PASS | One new public route (`/api/bot-hits`) with a token check before any DB read. Traffic tokens are excluded from the transfer. |
| Tests: behavior at public entry points, no ORM mocks | PASS | PASS | quickstart.md plus service-level tests on the test DB |
| Plugin version bump for new MCP tools | PASS | PASS | One patch bump per story PR (R18) |
| Public specs carry no implementation mechanics | PASS | PASS | The maintainer spec record (`docs/maintainers/specs/0023-…`) is written at design level only. These speckit files stay in `specs/`. |

No violations, so Complexity Tracking is limited to the justified items below.

## Project Structure

### Documentation (this feature)

```text
specs/001-ai-visibility-growth-suite/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── server-functions.md
│   ├── mcp-tools.md
│   └── bot-hits-ingest.md
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── db/
│   ├── growth-allowances.schema.ts        # usage_allowance_claims          (US2)
│   ├── project-profile.schema.ts          # project_profiles, *_links       (US3)
│   ├── ai-visibility.schema.ts            # + ai_match_assessments (US1), ai_prompt_classifications (US4),
│   │                                      #   track_ads/ads_collected + ai_sponsored_placements (US9)
│   ├── readiness.schema.ts                # US2
│   ├── schema-markup.schema.ts            # US3
│   ├── brand-analysis.schema.ts           # US5
│   ├── knowledge.schema.ts                # US6
│   ├── content.schema.ts                  # US7
│   ├── traffic.schema.ts                  # US8
│   └── pg/<same files>.schema.ts          # Postgres mirrors; plus schema.ts, d1/schema.ts, pg/schema.ts barrels
├── shared/
│   ├── ai-engine-weights.ts               # US1 reach-index weights + source/date
│   ├── ai-bots.ts                         # US2/US8 bot catalog + AI referrer hosts
│   ├── growth-limits.ts                   # per-plan allowance maps
│   └── billing-credit-features.ts         # + new CreditFeature keys
├── server/
│   ├── lib/
│   │   ├── audit/page-analyzer.ts         # + jsonLdScripts capture (US3/US2)
│   │   ├── audit/discovery.ts             # + sitemap <lastmod> (US8)
│   │   ├── schema-org/{extract,rules,generate}.ts           # US3
│   │   ├── readiness/{checks,readingAge}.ts                 # US2
│   │   ├── knowledge/{extractPdf,extractDocx}.ts            # US6
│   │   └── bot-verification.ts                              # US8
│   ├── billing/allowances.ts              # claimAllowance / releaseAllowance (R4)
│   ├── workflows/GrowthJobWorkflow.ts     # discriminated payloads (R2)
│   ├── workflows/AiVisibilityWorkflow.ts  # + assessment step (US1), sponsored parse (US9)
│   ├── features/
│   │   ├── ai-visibility/services/{aiVisibilityMetrics,aiMentionAssessment,aiAds}.ts
│   │   ├── ai-visibility/providers/dataforseoSponsored.ts               # US9
│   │   ├── prompt-intelligence/{services,repositories}/                 # US4
│   │   ├── readiness/{services,repositories}/                           # US2
│   │   ├── schema-markup/{services,repositories}/                       # US3
│   │   ├── brand-analysis/{services,repositories}/                      # US5
│   │   ├── knowledge/{services,repositories}/                           # US6
│   │   ├── content/{services,repositories}/                             # US7
│   │   ├── traffic/{services,repositories}/                             # US8
│   │   └── ga4/services/Ga4ReportDefinitions.ts  # + ai_assistants channel (US8)
│   └── mcp/tools/<one file per tool>.ts   # registered in mcp/server.ts
├── serverFunctions/{aiVisibilityMetrics,readiness,schema,projectProfile,promptIntelligence,
│                    brandAnalysis,knowledge,content,traffic,aiAds}.ts
├── types/schemas/<same names>.ts
├── routes/
│   ├── _app/p/$projectId/{readiness,schema,prompt-intelligence,brand-analysis,knowledge,
│   │                      content,traffic,ai-ads}.tsx (+ child routes for tabs/wizard)
│   └── api/bot-hits.ts                    # public ingest (US8)
└── client/
    ├── navigation/items.ts                # new nav entries in "AI Visibility" and a new "Build visibility" group
    └── features/{ai-visibility (extended),readiness,schema-markup,prompt-intelligence,
                  brand-analysis,knowledge,content,traffic,ai-ads}/

Config touched once (US2 PR, when GrowthJobWorkflow lands):
wrangler.jsonc, wrangler.standalone.json, everyapp.config.ts (+ workflow; + public /api/bot-hits in US8;
openrouter provider "why" text), src/server.ts, src/standalone-server.ts, src/env.d.ts,
deploy/alchemy/alchemy.run.ts (BOT_HITS_RATE_LIMIT, namespace 1006, US8),
src/server/features/every-app-transfer/protocol.ts (exclude traffic_sites, US8)
```

**Structure Decision**: Single full-stack app. Each story is a vertical slice under `src/server/features/<story>` with matching `serverFunctions`, `types/schemas`, routes and `client/features` folders, following the existing feature layout. The cross-story code is small and lives where its siblings already live: `shared/`, `server/lib/`, `server/billing/`.

## Delivery order and dependencies

| PR | Story | Depends on | Notable shared pieces introduced |
|---|---|---|---|
| 1 | US1 Visibility metrics | — | `ai_match_assessments`, engine weights, the assessment step in `AiVisibilityWorkflow` |
| 2 | US2 Readiness audit | — | `GrowthJobWorkflow`, `usage_allowance_claims` + `allowances.ts`, `ai-bots.ts` (UA list), JSON-LD capture in `analyzeHtml` |
| 3 | US4 Prompt Intelligence | PR2 (workflow) | `ai_prompt_classifications` |
| 4 | US3 Schema loop | PR2 | `project_profiles`, `schema-org/*` |
| 5 | US6 Knowledge base | PR2, PR4 (profile UI) | `unpdf`, `fflate` |
| 6 | US5 Brand analysis | PR1 (sentiment), PR5 (optional grounding) | — |
| 7 | US7 Content studio | PR3, PR5, PR6 | recommendations engine |
| 8 | US8 Traffic | PR2 (bot catalog) | public ingest route, rate limit binding, GA4 channel |
| 9 | US9 Ads | PR1 | `ai_sponsored_placements` |

US1, US2 and US8's ingest groundwork can proceed in parallel worktrees. Any migration conflicts are resolved by regenerating the migrations on rebase.

## Risks

- **Provider ad coverage (US9)**: ChatGPT and Gemini ad blocks are unverified. Ship Google-only and label the other engines "not collected" (R17).
- **LLM cost growth (US1 assessment)**: One call per observation adds cost to every run. Batch several observations per call, show the cost in the tracker's cost review, and allow turning assessment off per tracker if needed.
- **Ingest abuse (US8)**: The route is public. Hashed tokens, size and event caps, an optional rate limit, a host filter and a catalog-only filter bound the stored rows. Raw rows are purged after 30 days.
- **Worker bundle size (US6)**: `unpdf` loads lazily, only on the upload path. Measure it with the existing bundle check before merging.
- **Monthly allowances are new infrastructure (R4)**: They're kept minimal (one table, two functions) and covered by a concurrency test on the test DB.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| One new multiplexed Workflow (`GrowthJobWorkflow`) | Site checks, analyses and article generation exceed request limits | Separate bindings per job cost 6× the wiring. Overloading `AiVisibilityWorkflow` mixes retry policies. |
| `usage_allowance_claims` table | The spec requires visible monthly limits, and count-then-act is forbidden | Autumn metered features don't exist on self-host and need dashboard config |
| Public ingest route | Bot visits can only be observed server-side (clarified: log forwarding + snippet) | A JavaScript tag misses bots. Pull APIs need customer credentials and lack per-UA detail. |
