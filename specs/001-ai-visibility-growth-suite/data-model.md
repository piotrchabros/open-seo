# Data Model: AI Visibility Growth Suite

Every table below is declared twice: in SQLite (`src/db/<domain>.schema.ts`) and in Postgres (`src/db/pg/<domain>.schema.ts`). Each is registered in `src/db/schema.ts`, `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and the schema-parity test, and ships with a generated migration for each dialect. Migrations are additive only.

Conventions for all tables:
- `id` is a text UUID from `crypto.randomUUID()`.
- Timestamps are ISO text, stamped in code.
- Foreign keys cascade from `projects` or `organizations`.
- Every query filters on `project_id` (or `organization_id` for org-scoped rows).

Story tags show which PR introduces each table.

---

## Shared

### usage_allowance_claims (US2)
Admission for monthly allowances (research R4).

| column | type | notes |
|---|---|---|
| id | text PK | |
| organization_id | text FK → organizations | |
| allowance | text enum | `readiness_url`, `brand_analysis`, `article`, `schema_site_page` |
| period | text | `YYYY-MM` (UTC billing month) |
| slot | integer | 1..limit |
| subject_id | text | id of the row consuming the unit (e.g. readiness_results.id) |
| created_at | text | |

- Unique index on `(organization_id, allowance, period, slot)`.
- **Releasing a unit**: delete the row (for a "could not be checked" URL). Slots are reused.
- **Hosted only**: self-host never writes rows.

### project_profiles (US3; edited from US6 UI)
Typed company facts for schema generation. Prose stays in `project_context_sections` (FR-060).

| column | type | notes |
|---|---|---|
| project_id | text PK FK → projects | 1:1 |
| legal_name | text null | |
| logo_url | text null | validated http(s) |
| street, locality, region, postal_code, country_code | text null | |
| phone, email | text null | |
| founding_date | text null | `YYYY` or `YYYY-MM-DD` |
| updated_at, updated_by | text | |

### project_profile_links (US3)
`sameAs` links, normalized.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| url | text | unique per project |

### growth_jobs
Registry of running `GrowthJobWorkflow` instances, so account deletion can find and terminate them.

| column | type | notes |
|---|---|---|
| id | text PK | the workflow instance id |
| project_id | text FK → projects (cascade) | |
| kind | text | job kind (for example readiness audit, schema check, prompt classification) |
| created_at | text | |

- `startGrowthJob` inserts the row before starting the instance. If the start fails, the row is removed.
- The run deletes its row when it ends, whatever the outcome.
- Account deletion terminates every listed instance of the erased projects.

---

## US1: Visibility metrics

### ai_match_assessments
1:1 with `ai_matches`. A missing row means "not assessed".

| column | type | notes |
|---|---|---|
| match_id | text PK FK → ai_matches (cascade) | |
| sentiment | text enum | `positive`, `neutral`, `negative` |
| citation_quality | text enum | `primary`, `supporting`, `passing`, `none` |
| model | text | model id used |
| assessed_at | text | |

**Derived, not stored**: visibility, reach index, average position, citation rate, sentiment split and biggest movers. Each is computed per window from `ai_observations` ⋈ `ai_matches` ⋈ `ai_match_assessments`. The engine weights are a constant (`src/shared/ai-engine-weights.ts`).

---

## US2: AI-readiness audit

### readiness_audits

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| status | text enum | `queued`, `running`, `completed`, `failed` |
| url_count | integer | |
| created_by | text | user id |
| created_at, completed_at | text | |
| duration_ms | integer null | |

### readiness_results
One row per URL in an audit.

| column | type | notes |
|---|---|---|
| id | text PK | |
| audit_id | text FK → readiness_audits (cascade) | |
| url | text | normalized |
| status | text enum | `pending`, `checked`, `unreachable` |
| error | text null | reason when unreachable |
| reading_age | real null | |
| question_ratio | integer null | % question-style headings |
| passed | integer null | |
| applicable | integer null | |

- Unique index on `(audit_id, url)`.

### readiness_checks
Normalized check outcomes.

| column | type | notes |
|---|---|---|
| result_id | text FK → readiness_results (cascade) | |
| check | text enum | `howto`, `organization`, `breadcrumb`, `faq`, `structure`, `crawl`, `authority`, `style` |
| outcome | text enum | `pass`, `fail`, `na` |
| detail | text null | short machine-readable reason key; the fix text comes from a constant map |

- Primary key is `(result_id, check)`.
- Reading age is reported as a metric. It counts toward the score only through `style`, which passes when the reading age falls in the recommended band (`RECOMMENDED_READING_AGE` in `src/server/lib/readiness/readingAge.ts`) and is `na` when the language has no reading-age formula. `question_ratio` is informational only and never affects `outcome` or the score.

**State machine**: `queued → running → completed | failed`. A URL that ends as `unreachable` releases its allowance claim.

---

## US3: Schema loop

### schema_checks

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| mode | text enum | `page`, `site` |
| root_url | text | |
| domain | text | for grouping |
| status | text enum | `queued`, `running`, `completed`, `failed` |
| created_at, completed_at | text | |

### schema_check_pages

| column | type | notes |
|---|---|---|
| id | text PK | |
| check_id | text FK (cascade) | |
| url | text | |
| status | text enum | `checked`, `unreachable`, `no_schema`, `has_issues`, `ok` |

### schema_page_types

| column | type | notes |
|---|---|---|
| page_id | text FK (cascade) | |
| type | text | schema.org type found |

- Primary key is `(page_id, type)`.

### schema_page_issues

| column | type | notes |
|---|---|---|
| id | text PK | |
| page_id | text FK (cascade) | |
| type | text | |
| property | text null | |
| severity | text enum | `critical`, `recommended`, `parse_error` |

### schema_recommendations

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| domain | text | |
| schema_type | text | e.g. `Organization` |
| scope | text enum | `site`, `page` |
| page_url | text null | when scope = page |
| stage | text enum | `generate`, `deploy`, `recheck`, `resolved`, `dismissed` |
| priority | integer | 1–5 |
| reason_key | text | maps to copy |
| source_check_id | text FK → schema_checks | the check that raised it |
| generated_markup | text null | JSON-LD text |
| deployed_at, resolved_at | text null | |
| created_at, updated_at | text | |

- Partial unique index on `(project_id, domain, schema_type, coalesce(page_url,''))` where `stage NOT IN ('resolved','dismissed')`.

**State machine**:
```
generate → (user downloads/copies) → deploy → (user marks deployed) → recheck → resolved
                                                                    ↘ (recheck still missing) → deploy
any open stage → dismissed
```

---

## US4: Prompt Intelligence

### ai_prompt_classifications
1:1 with `ai_prompts`. Not stored as columns, because editing a prompt's text creates a new prompt row (R5/R6). When a prompt is edited, `projectAiConfiguration` copies the user overrides (`ai_prompt_overrides`) to the new prompt id.

| column | type | notes |
|---|---|---|
| prompt_id | text PK FK → ai_prompts (cascade) | |
| priority | integer | 1–5 |
| priority_source | text enum | legacy, always `ai`; overrides live in `ai_prompt_overrides` |
| health | text enum | `healthy`, `average`, `weak` |
| health_factor | text null | key: `too_generic`, `branded`, `low_intent`, `ambiguous`, `off_profile` |
| fit | text enum | `fits`, `partial`, `off_profile` |
| funnel_stage | text enum | `awareness`, `consideration`, `comparison`, `decision` |
| funnel_source | text enum | legacy, always `ai`; overrides live in `ai_prompt_overrides` |
| model | text null | |
| classified_at | text | |

**Lifecycle**:
- A prompt without a row counts as "awaiting rating".
- Reclassification only writes the AI rating. User choices live in `ai_prompt_overrides`, so they are never overwritten.
- Hard delete is allowed only for archived prompts. Their observations are deleted by cascade, after an explicit confirmation.

### ai_prompt_overrides
The person's own priority and/or funnel stage for a prompt, rated or not. Read over the AI rating; a null field falls back to the AI value. Works for prompts that have no rating yet.

| column | type | notes |
|---|---|---|
| prompt_id | text PK FK → ai_prompts (cascade) | |
| priority | integer null | 1–5 |
| funnel_stage | text enum null | `awareness`, `consideration`, `comparison`, `decision` |
| updated_at | text | |

---

## US5: Brand analysis

### brand_analysis_runs

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| status | text enum | `queued`, `running`, `completed`, `failed` |
| window_start, window_end | text | answers analysed |
| answers_analysed | integer null | |
| created_by, created_at, completed_at | text | |

- Partial unique index: one active run (`queued` or `running`) per project.

### brand_analysis_topics
One gap row per topic.

| column | type | notes |
|---|---|---|
| id | text PK | |
| run_id | text FK (cascade) | |
| topic | text | |
| prompt_count | integer | |
| leader_name, leader_domain | text | |
| leader_engines, engines_total | integer | |
| leader_avg_position | real null | |
| gap_pct | integer | 0–100; severity band derived (<33 low, 33–66 moderate, >66 critical) |
| why_leader_wins | text | |
| why_we_miss | text | |

### brand_analysis_evidence

| column | type | notes |
|---|---|---|
| topic_id | text FK (cascade) | |
| observation_id | text FK → ai_observations (cascade) | |

- Primary key is `(topic_id, observation_id)`.

### brand_analysis_statements
Consistency audit findings.

| column | type | notes |
|---|---|---|
| id | text PK | |
| run_id | text FK (cascade) | |
| observation_id | text FK → ai_observations (cascade) | |
| statement | text | quoted from the answer |
| conflicts_with | text | the profile section key |
| explanation | text | |

**Derived**: the sentiment trend comes from `ai_match_assessments` over time (US1). Nothing is stored per run.

---

## US6: Knowledge base

### knowledge_catalogs

| column | type | notes |
|---|---|---|
| id | text PK | |
| organization_id | text FK → organizations (cascade) | always set |
| project_id | text null FK → projects (cascade) | NULL = shared base |
| parent_id | text null FK → knowledge_catalogs | nesting |
| topic | text null | linked prompt group (matches `ai_prompts.topic`) |
| name | text | |
| deleted_at | text null | trash |
| created_at, updated_at | text | |

- Partial unique index on `(organization_id, name)` where `project_id IS NULL AND deleted_at IS NULL`.
- Partial unique index on `(project_id, name)` where `deleted_at IS NULL`.

### knowledge_documents

| column | type | notes |
|---|---|---|
| id | text PK | |
| organization_id | text FK | denormalized for org-scoped filtering |
| catalog_id | text FK → knowledge_catalogs (cascade) | |
| kind | text enum | `file`, `text`, `url` |
| name | text | |
| mime_type | text null | |
| source_url | text null | |
| char_count | integer | |
| status | text enum | `processing`, `ready`, `failed` |
| error | text null | |
| deleted_at | text null | |
| created_by, created_at, updated_at | text | |

### knowledge_document_texts

| column | type | notes |
|---|---|---|
| document_id | text PK FK (cascade) | |
| content | text | ≤ 200,000 chars |

### knowledge_document_materials
Coverage tags.

| column | type | notes |
|---|---|---|
| document_id | text FK (cascade) | |
| material | text enum | `hard_numbers`, `case_studies`, `scope_audience`, `source_urls`, `differentiators` |

- Primary key is `(document_id, material)`.
- Catalog coverage is the union of its live documents' tags (derived).

### knowledge_usage
Character stock guard, one row per organization (research R4).

| column | type | notes |
|---|---|---|
| organization_id | text PK FK → organizations (cascade) | |
| chars | integer | sum of `char_count` over live (not trashed, not purged) documents |
| updated_at | text | |

- **Admission**: the first statement of the `runBatch` that inserts the document is `INSERT … ON CONFLICT (organization_id) DO UPDATE SET chars = CASE WHEN knowledge_usage.chars + :n <= :limit THEN knowledge_usage.chars + :n END`. Over the limit the `CASE` yields NULL, which violates the `NOT NULL` on `chars`, so the whole batch (including the document insert) fails and maps to `ALLOWANCE_EXHAUSTED`. A zero-row `WHERE` was not used because a D1 batch cannot roll back on an affected-row count. A single document larger than the whole limit is refused before the batch.
- **Release**: trashing a document subtracts the `char_count` of the rows trashed with the same stamp, in the same batch, and restoring it adds it back through the same guarded update. Purging trashed rows doesn't change the total.
- Off hosted, `:limit` is unbounded.
- **Purge**: the daily tick hard-deletes catalogs and documents with `deleted_at` older than 30 days.

---

## US7: Content studio

### content_recommendations

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| type | text enum | `write`, `publish`, `index`, `optimize`, `sponsor` |
| prompt_id | text null FK → ai_prompts (set null) | |
| content_item_id | text null FK → content_items (cascade) | |
| url | text null | |
| reason_key | text | |
| priority | integer | |
| source | text enum | `visibility`, `brand_gap`, `schema`, `readiness`, `ads` |
| dedupe_key | text | |
| status | text enum | `open`, `done`, `dismissed` |
| created_at, updated_at | text | |

- Unique index on `(project_id, dedupe_key)`.

### content_items

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK | |
| prompt_id | text null FK → ai_prompts (set null) | |
| origin | text enum | `prompt`, `title`, `optimize` |
| title | text | |
| style | text | preset key |
| status | text enum | `brief`, `draft`, `ready`, `published`, `tracked` |
| generation_status | text enum null | `queued`, `running`, `failed` |
| author_id | text | |
| publication_url | text null | normalized |
| published_at | text null | |
| index_state | text enum null | `submitted`, `indexed`, `not_indexed`, `unknown` |
| index_checked_at | text null | |
| created_at, updated_at | text | |

### content_versions

| column | type | notes |
|---|---|---|
| id | text PK | |
| item_id | text FK (cascade) | |
| kind | text enum | `brief`, `generated`, `edited`, `source_import` |
| body_markdown | text | |
| created_by, created_at | text | |

### content_item_sources
A snapshot of the material used (spec edge case: deleting a catalog keeps article provenance).

| column | type | notes |
|---|---|---|
| id | text PK | |
| item_id | text FK (cascade) | |
| document_id | text null FK → knowledge_documents (set null) | |
| title | text | |
| excerpt | text | ≤ 4,000 chars |

### content_version_changes
The change list for an optimize result (spec US7 scenario 6).

| column | type | notes |
|---|---|---|
| id | text PK | |
| version_id | text FK → content_versions (cascade) | |
| position | integer | display order |
| check | text enum null | readiness check the change addresses (`howto` … `style`) |
| summary | text | |
| before_text, after_text | text null | short excerpts |

**Derived**:
- `citations` = count of `ai_sources` rows whose normalized URL equals `publication_url`.
- The `tracked` status is reached when citations > 0, or when the prompt is monitored and the item is published and indexed.

**Status**: `brief → draft → ready → published → tracked`. The user can step back to `draft`.

---

## US8: AI and crawler traffic

### traffic_sites

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK, unique | one site per project |
| method | text enum | `cloudflare_logpush`, `snippet` |
| token_hash | text unique | SHA-256 of the ingest token; the token is shown once |
| token_hint | text | last 4 chars |
| last_hit_at | text null | |
| sitemap_url | text null | |
| sitemap_synced_at | text null | |
| created_at | text | |

- Excluded from the Every App transfer: a new token is minted on the target.

### bot_hits
Raw recognised hits, kept 30 days.

| column | type | notes |
|---|---|---|
| id | text PK | |
| site_id | text FK (cascade) | |
| ts | text | |
| bot_id | text | catalog key |
| verified | integer bool | |
| path | text | |
| status | integer | |
| redirect_to | text null | |
| response_ms | integer null | |

- Index on `(site_id, ts)`.

### bot_hit_daily
Rollups.

| column | type | notes |
|---|---|---|
| site_id | text FK (cascade) | |
| day | text | `YYYY-MM-DD` UTC |
| bot_id | text | |
| verified | integer bool | |
| path | text | |
| status_class | integer | 2/3/4/5 |
| hits | integer | |
| total_ms | integer | |
| ms_samples | integer | |

- Primary key is `(site_id, day, bot_id, verified, path, status_class)`.
- Upserted with `ON CONFLICT DO UPDATE SET hits = hits + excluded.hits`, which works on both dialects.

### traffic_sitemap_urls

| column | type | notes |
|---|---|---|
| site_id | text FK (cascade) | |
| path | text | |
| source | text | sitemap file |
| lastmod | text null | |
| synced_at | text | |

- Primary key is `(site_id, path)`.

**Derived**:
- Totals, platform shares, top pages, crawl health and ChatGPT-User fetches all come from `bot_hit_daily` (verified rows only).
- The "data until" date is the last fully elapsed UTC day.
- Coverage status is `MAX(day)` per path: recent ≤ 7 days, stale, or never.

---

## US9: Ads in AI answers

Additive columns:
- `ai_trackers.track_ads` integer bool, default false.
- `ai_observations.ads_collected` integer bool, nullable. NULL = not collected, 0 = none found, 1 = found.

### ai_sponsored_placements

| column | type | notes |
|---|---|---|
| id | text PK | |
| observation_id | text FK → ai_observations (cascade) | |
| advertiser_domain | text | normalized registrable domain |
| advertiser_name | text null | |
| title | text null | |
| url | text null | |
| kind | text enum | `text_ad`, `shopping`, `sponsored_answer` |
| position | integer | |

**Derived**:
- Monetized prompts are those with ≥1 placement in the window.
- New advertisers are those whose `MIN(collected_at)` in the project falls in the window.
- The change in active creatives is distinct `(advertiser_domain, title, url)` now vs the previous window.

---

## Deletion and retention hooks

- Project deletion cascades every project-scoped table above.
- Account and organization deletion cascades `knowledge_*` and `usage_allowance_claims`.
- The daily tick, which runs off the 5-minute cron and is gated by time:
  - purges `bot_hits` older than 30 days;
  - purges `knowledge_*` rows in the trash for more than 30 days;
  - purges `usage_allowance_claims` older than 13 months;
  - refreshes the bot IP ranges in KV;
  - syncs sitemaps.
