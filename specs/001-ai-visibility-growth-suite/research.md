# Research: AI Visibility Growth Suite

Phase 0 decisions. Each entry lists the decision, why it was chosen, and the alternatives that lost. The technical context had no open NEEDS CLARIFICATION items after the spec clarification session. The items below resolve the unknowns found while mapping the codebase.

## R1. Delivery shape

- **Decision**: Ship nine vertical slices, one PR per user story, in this order: US1 → US2 → US4 → US3 → US6 → US5 → US7 → US8 → US9. Each slice owns its tables, migration pair, server functions, MCP tools, UI and nav entry.
- **Rationale**: Every story is independently testable (spec). US4 comes before US3 because US7 needs its priorities. US6 comes before US5 because gap explanations can cite knowledge-base material. US8 and US9 have external dependencies (site connection, provider ad coverage), so they go last.
- **Alternatives**: One large branch was rejected (unreviewable, conflicts with the review rules). A shared "growth core" PR first was rejected: it would be a speculative abstraction layer, which AGENTS.md says to avoid.

## R2. Background work

- **Decision**: Add one Workflow binding, `GrowthJobWorkflow`, with a discriminated payload: `readinessAudit`, `schemaCheck`, `promptClassification`, `brandAnalysis`, `articleGeneration`, `knowledgeIngest`. Mention assessment (sentiment and citation quality) runs as a new final step of the existing `AiVisibilityWorkflow`, because it belongs to the same run. Each domain keeps its own run or status row. There is no generic jobs table.
- **Rationale**: One new binding means one set of wrangler, standalone, everyapp, export and env edits instead of six. `AiVisibilityWorkflow` already multiplexes payload kinds, so the pattern is established. Paid steps use `SINGLE_ATTEMPT`. Free steps (fetching, parsing) retry.
- **Alternatives**: Running jobs inline in server functions was rejected: a site-mode schema check and article generation exceed request time. Overloading `AiVisibilityWorkflow` with unrelated jobs was rejected because it blurs that workflow's purpose and its retry policy. A generic job queue was rejected because the repository has no queues.

## R3. LLM work and billing

- **Decision**: All LLM calls use `requireOpenRouterAccess` → `buildChatAgentModel` → `generateText` with `Output.object(zod)`, wrapped in `withResearchAdmission` and billed per step through `billResearchSpend` and `requireOpenRouterCostUsd`. The pattern is in `aiPromptSuggestions.ts`. Add new `CreditFeature` keys: `ai_mention_assessment`, `ai_prompt_classification`, `brand_analysis`, `content_generation`, `knowledge_ingest`. The UI uses `OpenRouterKeyGate` when no key is configured.
- **Rationale**: This is the only sanctioned LLM path. It works in hosted, self-host and Every App (gateway) modes and fails closed on hosted.
- **Alternatives**: Workers AI was rejected: it is stubbed out of the bundle. Direct provider SDKs were rejected: no key gating or cost accounting.

## R4. Monthly allowances (audit URLs, analyses, articles, knowledge characters)

- **Decision**: Add a new `usage_allowance_claims` table with a unique key on `(organization_id, allowance, period, slot)`. To admit N units, insert N rows with the next free slot numbers, all at or below the plan limit, in one `runBatch`. A unique-constraint violation means the allowance is exhausted or a concurrent claim won. Units that end in "could not be checked" are released by deleting their claim. Limits are per-plan maps in `src/shared/growth-limits.ts`, like `KEYWORDS_PER_CONFIG_BY_PLAN`. Off hosted, the limit is unbounded and no claims are written. Knowledge characters are a stock limit, not a monthly flow. They use a `knowledge_usage(organization_id PK, chars)` guard row updated by a conditional upsert (`chars + :n <= :limit`, otherwise NULL into a NOT NULL column) as the first statement of the batch that inserts the document. The constraint failure aborts the batch and means the limit is reached. Trashing a document decrements the total and restoring it re-admits it (data-model.md, US6).
- **Rationale**: Admission is insert-first and backed by a constraint, as the review guidelines require. It is portable across SQLite and Postgres, and it doesn't need Autumn product changes for each allowance.
- **Alternatives**: Autumn metered features were rejected: they need billing-dashboard configuration and do not exist on self-host. Count-then-act was rejected as forbidden. Credits only (no allowance) was rejected because the spec asks for visible URL limits.

## R5. Mention assessment (sentiment and citation quality)

- **Decision**: After a run's answers are saved, `AiVisibilityWorkflow` runs a batched assessment step. One structured LLM call per observation covers every tracked brand matched in that answer and returns `sentiment` (positive, neutral, negative) and `citationQuality` (primary, supporting, passing, none). Results are stored 1:1 with `ai_matches` in `ai_match_assessments`. A failed or skipped assessment leaves no row, and the UI shows "not assessed".
- **Rationale**: Answers are already stored as markdown, so assessment never needs the raw payload. Limiting it to tracked brands bounds the cost and supports both the brand=competitor and sentiment filters (FR-013).
- **Alternatives**: Columns on `ai_matches` were rejected: they mix collection facts with model judgements, and the matcher re-creates rows. Lexicon-based sentiment was rejected: it is poor in Polish and other non-English markets.

## R6. Period metrics, reach index and position

- **Decision**: A new `aiVisibilityMetrics` service computes visibility, citation rate, average position and sentiment split over a date window. It reads all completed observations in the window and slices them by engine, topic and prompt. It reuses `summarizeAiBrands` for position, which ranks the brand among tracked brands by first mention; the spec wording is adjusted to "among tracked brands". Reach index = Σ(engine visibility × engine weight) / Σ(weights of engines tracked). The weights are a dated constant in `src/shared/ai-engine-weights.ts`, with the source shown in a tooltip. Biggest movers extends the trend repository's prompt × engine cell logic and requires at least 7 days per period.
- **Rationale**: This keeps one definition of position and matched cells. Weights stay transparent and easy to update.
- **Alternatives**: Ranking against every brand in the answer was rejected: it would need entity extraction for untracked brands, which the matcher doesn't do. Live market-share APIs were rejected: there is no reliable free source.

## R7. Page fetching for readiness and schema checks

- **Decision**: Reuse `normalizeAndValidateStartUrl`, `isCrawlableUrl`, the workflow fetch helper (status, headers, `x-robots-tag`, `readBodyCapped`) and `analyzeHtml`. Extend `analyzeHtml` to also return the raw `application/ld+json` script bodies, capped at 20 scripts and 64 KB each, next to the existing `hasStructuredData` flag. Rendering stays off by default. It is used only when the plain fetch returns an empty shell, with rendering credits held as in `rendering-billing.ts`.
- **Rationale**: The SSRF guarantees and size caps already exist. A single parser pass serves the site audit, the readiness audit and schema checks.
- **Alternatives**: A second HTML parser or cheerio in production was rejected: cheerio is a dev dependency and would duplicate the parse. Microdata and RDFa extraction is out of scope for v1, because JSON-LD is what generators emit. This is documented in the UI.

## R8. Readiness checks (definitions)

- **Decision**: These are pure functions over `PageAnalysis` plus the extracted JSON-LD and the robots.txt result:
  - **HowTo / FAQ / Breadcrumb / Organization**: pass when a valid node of that type exists. Not applicable when page signals don't call for it (HowTo needs an ordered list under a "how to" heading; FAQ needs ≥2 question headings; Breadcrumb doesn't apply on the home page; Organization applies on the home page and about pages only).
  - **Structure**: one h1, no heading-level skips, ≥1 list or table, and the first paragraph after the h1 is ≤60 words.
  - **Crawl**: 2xx status, indexable, and allowed for GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot by `robots-parser` with the shared bot catalog (R10).
  - **Authority**: ≥3 of author, published or modified date, ≥2 outbound links to other domains, an about or contact link.
  - **Reading age**: Flesch–Kincaid grade + 5 for English, and a Pisarek-style FOG variant for Polish. Other languages report "n/a".
  - **Q/A style**: the share of headings phrased as questions, reported as `q/a` percentages.
- **Rationale**: These checks are deterministic, cheap and explainable, and they need no LLM. Each failure maps to a fixed fix text.
- **Alternatives**: LLM judging was rejected: it costs money, isn't reproducible, and is hard to explain.

## R9. Schema generation

- **Decision**: Generation is deterministic templates, not an LLM: Organization or LocalBusiness, WebSite, BreadcrumbList (from the URL path), FAQPage (from question headings and the following paragraph) and Article. They are filled from a new typed `project_profiles` row (legal name, logo, address, phone, email, founding date, sameAs links) plus the project name and domain. The validator is a hand-kept table of required and recommended properties per type in `src/server/lib/schema-org/rules.ts`.
- **Rationale**: Markup must be valid and stable. Templates make generation free and testable.
- **Alternatives**: LLM-written JSON-LD was rejected: it hallucinates properties and costs credits. Schema.org's full vocabulary was rejected as overkill for the 8–10 types we recommend.

## R10. Bot catalog and verification

- **Decision**: Add `src/shared/ai-bots.ts`, one catalog of bots with id, name, operator, category (`ai_assistant` | `ai_agent` | `ai_search_crawler` | `seo_crawler`), user-agent pattern and verification method. The methods are: published IP-range JSON (OpenAI, Google, Bing, Perplexity, Apple, Ahrefs), reverse-DNS forward-confirm (for example Semrush, Yandex), web-bot-auth signature (when the request carries one), or `none` (always "unverified"). IP ranges are fetched by the daily tick and cached in KV. Reverse DNS uses the DNS-over-HTTPS helper style already in `url-policy.ts`. The same catalog supplies the AI-referrer host list for GA4 and the user agents for the readiness crawl check.
- **Rationale**: One source of truth for three features, and verification meets FR-081 and SC-006.
- **Alternatives**: A third-party bot-detection API was rejected: it adds cost and leaks visitor data. User-agent only was rejected because spoofing is common.

## R11. Traffic ingestion (clarified: log forwarding + server snippet)

- **Decision**: Add a public endpoint `POST /api/bot-hits`, authenticated by `Authorization: Bearer <site ingest token>`. The token is stored only as a SHA-256 hash. The endpoint accepts two body formats:
  - (a) Cloudflare Logpush HTTP destination: gzip NDJSON with the standard HTTP request fields.
  - (b) the OpenSEO snippet format: a JSON array of `{ts, ua, ip, path, status, redirect, ms}`.
  It drops every non-catalog user agent, verifies the rest, drops the IP and writes raw `bot_hits` (kept 30 days) plus upserted `bot_hit_daily` rollups. Limits: 1 MB body, 5,000 events per request, a token-shape check before any DB read, and an optional `BOT_HITS_RATE_LIMIT` binding. Snippets ship as documentation for a Cloudflare Worker, Node/Express middleware, PHP, and an nginx `log_format` + `curl` forwarder. Every App adds the path to `public`. On Cloudflare Access self-host, the setup docs say to bypass Access for this path.
- **Rationale**: Log forwarding sees every bot, including ones that don't run JavaScript. Not storing IPs limits privacy exposure. Rollups keep pages fast.
- **Alternatives**: A JavaScript tag was rejected in clarification. Pulling the Cloudflare GraphQL Analytics API was rejected: it needs a customer API token and doesn't give per-user-agent detail on every plan. Storing raw logs in R2 was rejected: R2 isn't declared for Every App, and the queries need SQL.

## R12. Sitemap coverage

- **Decision**: Extend the discovery sitemap parser to keep `<lastmod>`. Store the URLs in `traffic_sitemap_urls` (path, lastmod, source sitemap, synced_at). Sync runs on demand and daily. Coverage status comes from `MAX(day)` in `bot_hit_daily` per path: recent ≤ 7 days, stale > 7 days, never.
- **Rationale**: This reuses the existing SSRF-safe sitemap fetch.
- **Alternatives**: Storing last-visit columns on sitemap rows was rejected: it duplicates the rollup and drifts from it.

## R13. AI referral sessions (GA4)

- **Decision**: Add `channel: "ai_assistants"` to `Ga4Channel`, with a report filter on `sessionSource` matching the catalog's referrer hosts (chatgpt.com, chat.openai.com, perplexity.ai, gemini.google.com, copilot.microsoft.com, claude.ai, and others). Overview cards reuse the `traffic_acquisition`, `landing_pages` and `key_events` reports with `comparePreviousPeriod`.
- **Rationale**: This is a small addition to an existing report definition.
- **Alternatives**: GA4 custom channel groups were rejected: they need property admin changes by the user.

## R14. Knowledge base storage and parsing

- **Decision**: Store only the extracted text, in `knowledge_document_texts` (one row per document, capped at 200,000 characters per document). Original binaries are not kept. Upload happens through a POST server function taking `FormData`, with a 10 MB limit and a type allowlist (pdf, docx, txt, md, html). Extraction uses `unpdf` for PDF (Workers-compatible), `fflate` + `htmlparser2` over `word/document.xml` for DOCX, and `analyzeHtml`'s body text for HTML and URLs. URL documents go through `scrape.readPages`, raised to 200,000 characters for this caller. Material-coverage tags come from one LLM classification per document (`knowledge_ingest` credit feature).
- **Rationale**: This avoids R2, which Every App doesn't declare, and keeps account deletion and transfer simple: the rows cascade with the organization and project. The two new dependencies are small.
- **Alternatives**: R2 originals were rejected for portability. mammoth was rejected: it's large and Node-oriented.

## R15. Shared vs project base

- **Decision**: `knowledge_catalogs.organization_id` is always set. `project_id` NULL means the catalog is in the shared base. All queries filter on `organization_id`. Project-scoped queries add `project_id = ? OR project_id IS NULL`. Moving a catalog to the shared base requires a name that is unique among the organization's shared catalogs, enforced by a partial unique index. Soft delete sets `deleted_at`, and the daily tick purges rows older than 30 days.
- **Rationale**: This is the organization-scoped access the review guidelines require, enforced with explicit columns and no JSON.
- **Alternatives**: A separate shared table was rejected because it duplicates the schema.

## R16. Content studio

- **Decision**:
  - **Recommendations** are deterministic rules, recomputed after each AI visibility run, brand analysis or schema check, and upserted by `(project_id, dedupe_key)`. The rules:
    - `write`: a high-priority prompt with no content item.
    - `publish`: an item that is ready but not published.
    - `index`: an item that is published but not indexed.
    - `optimize`: a published item with no citations after 4 weeks.
    - `sponsor`: a free prompt in an ad-capable engine (US9 only, no purchase).
  - **The wizard** stores the brief and the article as `content_versions`.
  - **Article generation** runs in `GrowthJobWorkflow`. The model gets the brief, the selected knowledge excerpts, the profile and the style preset. It must return claims tagged with source ids. Untagged claims are wrapped as unverified marks that the editor shows.
  - **Indexing** calls `IndexNowService.submitUrls`. Index state comes from `GscService.inspectUrls` when GSC is connected.
  - **Citations** are counted live from `ai_sources` by normalized URL.
- **Rationale**: Rules are explainable and free. A citation count derived on read cannot drift.
- **Alternatives**: LLM-ranked recommendations were rejected: they cost money and aren't reproducible. A stored citation counter was rejected because it can drift.

## R17. Ads in AI answers

- **Decision**: Add `ai_trackers.track_ads` (default false) and `ai_observations.ads_collected` (nullable: NULL = not collected, false = collected with none, true = found). A new `parseSponsored(raw, engine)` next to `parseDataforseoAnswer` reads Google organic `paid` and shopping items on the `google_ai_overview` and `google_ai_mode` tasks we already fetch. It returns NULL for every other engine until the provider exposes ad blocks, which is re-checked each release. Rows go to `ai_sponsored_placements`. An advertiser's "first seen" is `MIN(collected_at)` per normalized advertiser domain within the project.
- **Rationale**: It's free (no new provider calls), honest about coverage (FR-092), and normalized.
- **Alternatives**: A separate ads provider was rejected: no budget, unclear terms. Storing raw payloads to backfill was rejected for size and retention reasons. The spec already says history starts at enablement.
- **Open risk**: The provider's coverage of ChatGPT and Gemini ad blocks is unverified. US9 may ship as Google-only with the other engines labelled "not collected".

## R18. MCP surface and plugin version

- **Decision**: Each story's PR registers its tools in `registerOpenSeoTools` (see contracts/mcp-tools.md) and bumps the three plugin.json files by one patch, relative to `origin/main`.
- **Rationale**: FR-006 and AGENTS.md.
