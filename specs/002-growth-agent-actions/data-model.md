# Data Model: Growth Agent, Actions and Content Plan

This feature adds **21 new tables** and one additive column on an existing table. Every new table is declared twice: in SQLite (`src/db/<domain>.schema.ts`) and in Postgres (`src/db/pg/<domain>.schema.ts`). Each is registered in `src/db/schema.ts`, `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and the schema-parity test, and ships with a generated migration for each dialect. Migrations are additive only.

New schema files:

| File | Tables |
|---|---|
| `src/db/growth-actions.schema.ts` | `growth_settings`, `growth_actions`, `growth_action_sources`, `growth_action_targets`, `growth_action_evidence`, `growth_action_events`, `growth_action_baselines`, `growth_action_measurements` (8) |
| `src/db/cited-pages.schema.ts` | `cited_pages`, `cited_page_competitors` (2) |
| `src/db/growth-analysis.schema.ts` | `growth_analyses`, `growth_analysis_inputs`, `growth_analysis_actions` (3) |
| `src/db/content-plan.schema.ts` | `content_topic_builds`, `content_topics`, `content_topic_keywords`, `content_keyword_sources`, `content_keyword_pages`, `content_keyword_fetches`, `content_plan_items` (7) |
| `src/db/ai-visibility.schema.ts` (existing file) | `ai_fan_out_queries` (1) |

Total: 8 + 2 + 3 + 7 + 1 = **21 new tables**.

## Conventions

- `id` is a text UUID.
- Timestamps are ISO text, written in code. Dates are `YYYY-MM-DD` text.
- Booleans use the dialect's boolean type (integer mode in SQLite, boolean in Postgres).
- Enum columns are plain text with no CHECK constraint, so a later enum value needs no migration. The allowed values are listed in the notes and enforced with Zod.
- Delete behaviour: "FK c" = on delete cascade, "FK n" = on delete set null.
- Every `project_id` is FK c to `projects`. Child tables without their own `project_id` are removed through their parent, so deleting a project removes every new table's rows.
- A column that is not marked `null` is not null.
- Every query filters on `project_id`, directly or through the parent row.
- A foreign key to a table that a later PR adds arrives as a nullable additive column in that later PR.
- Every per-user column ends in `user_id`, so the Every App transfer remaps it. No new table is excluded from that transfer.
- No user-id column has a foreign key (see "Per-user columns").

PR ids (A1 to A5, B1, C1, C3, D1, D2, F1) match the delivery order in `specs/002-growth-agent-actions/plan.md`. A column that arrives in a later PR than its table is tagged with that PR.

## Enums

Defined in `src/types/schemas/`.

| Name | Values |
|---|---|
| `GROWTH_ACTION_TYPES` | content, optimize, outreach, technical, schema, indexing, facts, other |
| `GROWTH_ACTION_STATUSES` | proposed, open, in_progress, done, measured, dismissed, no_longer_applies |
| `GROWTH_ACTION_ORIGINS` | imported, analysis, agent, user |
| `OPPORTUNITY_LEVELS` | high, medium, low |
| `EFFORT_LEVELS` | small, medium, large |
| `ACTION_SOURCE_KINDS` | content_recommendation, schema_recommendation, audit_issue, cited_page, brand_statement, analysis_signal, topic |
| `ACTION_SOURCE_STATES` | open, closed, resolved, withdrawn |
| `ACTION_TARGET_KINDS` | prompt, page, keyword |
| `ACTION_ACTOR_KINDS` | user, agent, mcp, analysis, system |
| `ACTION_EVENT_REASONS` | kept, dismissed, started, completed, reopened, source_closed, resolved_automatically, recheck_passed, no_longer_applies, opportunity_rose, reappeared, measured, imported, created |

`removed` is a derived source state, not a stored value of `ACTION_SOURCE_STATES`: the source's foreign key has become null (see `growth_action_sources`).

---

## Actions (PRs A1 to A5)

### growth_settings (A1; columns grow per stage)
One row per project. Holds settings and sync markers.

| column | type | notes |
|---|---|---|
| project_id | text PK, FK c to projects | 1:1 |
| actions_synced_at | text null | oldest-first ordering for the daily sync |
| monthly_capacity | integer null | C3. 1 to 60. The UI shows 4 when null |
| cannibalization_days | integer default 90 | C1. One of 28, 90, 180 |
| analysis_interval | text enum default `off` | D2. `off`, `weekly`, `monthly` |
| analysis_cap_usd | real null | D2. Required when `analysis_interval` is not `off` |
| analysis_next_run_at | text null | D2 |
| analysis_enabled_by_user_id | text null | D2. No foreign key. Set to null on account deletion |

Index: `(analysis_interval, analysis_next_run_at)`.

### growth_actions (A1)
The action queue. It points at findings through `growth_action_sources`. It does not copy them.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| dedupe_key | text | Names problem plus target, not the source. Built only in `src/shared/action-keys.ts` |
| type | text enum | `GROWTH_ACTION_TYPES` |
| origin | text enum | `GROWTH_ACTION_ORIGINS`. Not null, no default |
| status | text enum | `GROWTH_ACTION_STATUSES`. Not null, no default |
| title | text | At most 200 characters |
| theme | text | At most 80 characters |
| reason | text | At most 2000 characters |
| steps | text | At most 5000 characters, Markdown |
| opportunity | text enum | `OPPORTUNITY_LEVELS`. Effective value shown to the user |
| effort | text enum | `EFFORT_LEVELS`. Effective value shown to the user |
| system_opportunity | text enum null | Rule-computed level. Null for user-created actions |
| score | integer null | 0 to 100 |
| factor_demand, factor_gap, factor_business, factor_confidence | real null | 0 to 1. Null means missing, never shown as 0 |
| small_sample | boolean default false | |
| text_edited_at | text null | Freezes title, theme, reason and steps against import |
| rating_edited_at | text null | Freezes opportunity and effort against import |
| assignee_user_id | text null | No foreign key. Validated against current members on write |
| created_by_user_id | text null | No foreign key |
| due_date | text null | |
| content_item_id | text null, FK n to content_items | Claimed only while null |
| detected_at | text null | |
| problem_resolved_at | text null | Set at the sync or re-check time, in the same batch, when the action has at least one source and all of them are `resolved`, or when a technical re-check no longer finds the problem. A removed source that was never resolved blocks it. `closed` and `withdrawn` never set it. Cleared when the action returns or is reopened |
| done_at | text null | |
| status_changed_at | text null | |
| resolved_automatically | boolean default false | |
| dismissed_opportunity | text enum null | `OPPORTUNITY_LEVELS`. System level at dismissal, used by the return rule |
| return_reason | text enum null | `opportunity_rose` or `reappeared` |
| last_event_id | text | Guard for atomic status changes. Not null, no default: the action is inserted with the id of its creation event, and both are written in one batch. No foreign key (see "Foreign-key cycle check") |
| draft_markdown | text null | A5. At most 10,000 characters. Outreach draft |
| draft_updated_at | text null | A5 |
| recheck_id | text null | A4. Workflow instance id |
| recheck_started_at | text null | A4 |
| rechecked_at | text null | A4 |
| recheck_message | text null | A4 |
| recheck_status | text enum null | A4. `queued`, `running` |
| recheck_outcome | text enum null | A4. `resolved`, `still_detected`, `failed` |
| created_at, updated_at | text | |

- Unique index on `(project_id, dedupe_key)`.
- Indexes on `(project_id, status, score)` and `(content_item_id)`.
- There is no delete function. An unwanted action is dismissed.

### growth_action_sources (A1)
Links an action to the findings behind it. One source row maps to exactly one action.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| action_id | text FK c to growth_actions | |
| kind | text enum | `ACTION_SOURCE_KINDS` |
| state | text enum | `ACTION_SOURCE_STATES` |
| source_key | text | One of `content:<dedupeKey>`, `schema:<recId>`, `audit:<issueType>:<host>`, `cited:<urlKey>`, `statement:<promptId>:<section>`, `signal:<name>:<key>`, `topic:<id>` |
| label | text | Snapshot of the finding's label |
| content_recommendation_id | text null, FK n to content_recommendations | |
| schema_recommendation_id | text null, FK n to schema_recommendations | |
| audit_id | text null, FK n to audits | Latest audit that showed the issue |
| issue_type | text null | |
| cited_page_id | text null, FK n to cited_pages | A5 |
| brand_statement_id | text null, FK n to brand_analysis_statements | B1 |
| topic_id | text null, FK n to content_topics | C3 |
| last_seen_at | text | For an audit source: the `completed_at` of the newest audit evaluated for it, also when that audit resolved it. Audits older than this are ignored for the source, so deleting the newest audit revives nothing |

- Unique index on `(project_id, source_key)`.
- Index on `(action_id)`, and one index per foreign key column.
- A source is "removed" when it has a kind that needs a foreign key and that key is null. This is derived, not stored.

### growth_action_targets (A1)
The things an action is about. At most 25 per action.

| column | type | notes |
|---|---|---|
| id | text PK | |
| action_id | text FK c | |
| kind | text enum | `ACTION_TARGET_KINDS` |
| target_key | text | |
| label | text | Snapshot, so the target still reads after deletion |
| prompt_id | text null, FK n to ai_prompts | A prompt target with a null `prompt_id` is "removed" |
| url | text null | |
| keyword | text null | |
| added_by_user | boolean, default false | A person added it, so a finding's own targets do not replace it |

Unique index on `(action_id, target_key)`.

### growth_action_evidence (A1)
Short text snapshots that survive deletion of the source.

| column | type | notes |
|---|---|---|
| id | text PK | |
| action_id | text FK c | |
| evidence_key | text | |
| position | integer | Display order |
| kind | text enum | `finding`, `metric`, `answer`, `page`, `link` |
| label | text | At most 300 characters |
| value_text | text null | |
| provenance | text enum | `measured`, `estimated`, `missing` |
| from_date | text null | Start of the period |
| observed_at | text | |
| sample_size | integer null | |
| engines | text null | Display list |
| href | text null | Rendered only through the safe-link component |
| source_id | text null, FK n to growth_action_sources | |
| observation_id | text null, FK n to ai_observations | |

- Unique index on `(action_id, evidence_key)`.
- A refresh upserts rows whose sources are live. It never deletes a row of a kept or completed action when its source is removed.
- "Removed" is derived: `kind = 'answer'` with a null `observation_id`, or `kind = 'finding'` whose source row lost its reference.

### growth_action_events (A1)
Append-only history. Every change records who or what made it, and when.

| column | type | notes |
|---|---|---|
| id | text PK | |
| action_id | text FK c | |
| from_status | text null | Null for creation |
| to_status | text | |
| actor_kind | text enum | `ACTION_ACTOR_KINDS` |
| actor_user_id | text null | No foreign key. Set to the deleted-user marker on account deletion |
| actor_label | text null | Display-only, for example the MCP client label |
| reason | text enum | `ACTION_EVENT_REASONS` |
| note | text null | At most 500 characters |
| created_at | text | |

Index on `(action_id, created_at)`. Rows are never updated or deleted, except through the action's cascade.

### growth_action_baselines (A2)
One baseline per completion of an action.

| column | type | notes |
|---|---|---|
| id | text PK | |
| action_id | text FK c | |
| done_at | text | Completion day |
| search_finalized_at | text null | Set once the completion day is at least 3 days old and Search Console values are final |
| superseded_at | text null | Set when the action is completed again |

Index on `(action_id, done_at)`. Baselines are not deleted when the action is reopened.

### growth_action_measurements (A2 writes before-values, D1 writes after-values)
One row per baseline, checkpoint, metric and target.

| column | type | notes |
|---|---|---|
| id | text PK | |
| baseline_id | text FK c to growth_action_baselines | |
| target_id | text null, FK n to growth_action_targets | |
| target_key | text | Snapshot |
| target_label | text | Snapshot |
| weeks | integer | 2, 4 or 8 |
| metric | text enum | `ai_visibility`, `ai_citation_rate`, `gsc_clicks`, `gsc_impressions`, `gsc_position`, `rank_position` |
| before_from, before_to, after_from, after_to | text | UTC dates. Both sides are N times 7 days |
| before_value | real null | |
| before_sample | integer null | |
| after_value | real null | |
| after_sample | integer null | |
| status | text enum | `pending`, `compared`, `not_enough_data` |
| reason | text enum null | `too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed`, `reopened`, `branded_prompt`. `no_target` is derived for a completion with no target and never stored |
| due_at | text | Window end plus 1 day for prompts and keywords, plus 4 days for Search Console |
| measured_at | text null | |

- Unique index on `(baseline_id, weeks, metric, target_key)`.
- Index on `(status, due_at)`.

### cited_pages (A5)
Pages that AI answers cite, with a class and a brand check. Citation counts are not stored: they are read live from `ai_sources`.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| url_key | text | Normalized by `actionUrlKey` |
| url | text | |
| domain | text | |
| title | text null | |
| class | text enum | `listicle`, `directory`, `other`, `unknown` |
| class_source | text enum | `rule`, `user`. A user's class is never overwritten |
| rule_key | text null | The classification rule that matched |
| check_status | text enum default `unchecked` | `unchecked`, `checked`, `unreadable` |
| brand_present | boolean null | Null until checked |
| check_error | text null | |
| checked_at | text null | |
| created_at, updated_at | text | |

Unique index on `(project_id, url_key)`.

### cited_page_competitors (A5)
Competitors named on a checked page. Replaced on each check.

| column | type | notes |
|---|---|---|
| cited_page_id | text FK c to cited_pages | |
| domain | text | |
| name | text | |

Primary key `(cited_page_id, domain)`.

---

## Analysis (PR B1)

### growth_analyses
One row per analysis run, including skipped scheduled runs.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| trigger | text enum | `manual`, `scheduled` |
| status | text enum | `queued`, `running`, `completed`, `partial`, `interrupted`, `skipped` |
| instance_id | text null | Workflow instance id. Used for stale takeover |
| created_by_user_id | text null | No foreign key. Null for scheduled runs |
| created_at | text | |
| started_at | text null | |
| completed_at | text null | |
| estimated_cost_usd | real | Raw provider cost in USD. The maximum, not an expectation: 0 without a key, 0 while `ANALYSIS_CALL_MAX_USD` is null, otherwise `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD` |
| cap_usd | real | Manual run: `min(confirmed estimate, DEFAULT_ANALYSIS_CAP_USD)`; while the default is null, the confirmed estimate. Scheduled run: `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. On resume: `actual_cost_usd` plus the newly confirmed estimate, limited by the default cap once one exists |
| actual_cost_usd | real default 0 | |
| summary | text null | |
| summary_source | text enum null | `rule`, `model` |
| partial_reason | text enum null | `cap_reached`, `credits`, `source_failed`, `model_failed`. The enum is shared with `content_topic_builds`. An analysis never writes `credits`: running out of credits makes it `interrupted` with `INSUFFICIENT_CREDITS` so it can be resumed |
| skip_reason | text enum null | `already_running`, `over_cap`, `insufficient_credits`, `start_failed` |
| error | text null | An `ErrorCode` |
| viewed_at | text null | Drives the Actions indicator for scheduled runs and skips |

- Index on `(project_id, created_at)`.
- Partial unique index on `(project_id)` where `status IN ('queued','running')`. A second start gets `CONFLICT` with the running id.

### growth_analysis_inputs
Which data each run used. The "what it would add" text is a constant per source, not stored.

| column | type | notes |
|---|---|---|
| analysis_id | text FK c to growth_analyses | |
| source | text enum | The 12 values: `ai_visibility`, `search_console`, `analytics`, `rank_tracking`, `audit`, `readiness`, `schema`, `indexing`, `cited_pages`, `brand_analysis`, `bot_traffic`, `content_topics` |
| status | text enum | `used`, `empty`, `missing`, `failed` |
| row_count | integer null | |
| from_date, to_date | text null | |

Primary key `(analysis_id, source)`.

### growth_analysis_actions
The ranked actions of one run.

| column | type | notes |
|---|---|---|
| analysis_id | text FK c to growth_analyses | |
| action_id | text FK c to growth_actions | |
| rank | integer | |
| top_step | integer null | 1 to 3 |
| outcome | text enum | `new`, `returned`, `existing` |
| title | text | Snapshot |
| score | integer | |
| opportunity | text enum | `OPPORTUNITY_LEVELS`. Snapshot |
| text_source | text enum | `rule`, `model` |

Primary key `(analysis_id, action_id)`.

---

## Fan-out queries (PR F1)

### ai_fan_out_queries (declared in `src/db/ai-visibility.schema.ts`)
Child of `ai_observations`. "Collected" for an answer means at least one row. A missing or empty field means "not collected". Prompt, engine and date come from joins.

| column | type | notes |
|---|---|---|
| id | text PK | |
| observation_id | text FK c to ai_observations | |
| query | text | At most 500 characters, NUL removed |
| query_key | text | Normalized form |
| position | integer | |

- Unique index on `(observation_id, query_key)`.
- Index on `(query_key)`.
- At most 20 rows per observation.
- Pruning answers after 13 months removes their rows through the cascade.

---

## Content plan (PRs C1 and C3)

### content_topic_builds (C1)
One row per topic build.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| status | text enum | `queued`, `running`, `completed`, `partial`, `interrupted` |
| instance_id | text null | |
| grouping_mode | text enum | `rule`, `model`. Shown to the user |
| location_code | integer | Not null, no default. Copied from the project at start |
| language_code | text | Not null, no default. Copied from the project at start |
| search_from, search_to | text null | |
| keyword_count | integer null | |
| estimated_cost_usd | real | |
| cap_usd | real | The server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold and never raises it. `DEFAULT_ANALYSIS_CAP_USD` does not apply |
| actual_cost_usd | real default 0 | |
| partial_reason | text enum null | `cap_reached`, `credits`, `source_failed`, `model_failed`, the same enum as `growth_analyses`. A build that runs out of credits writes `partial` with `credits`, because a build is not resumed |
| error | text null | An `ErrorCode` |
| created_by_user_id | text | No foreign key |
| created_at | text | |
| completed_at | text null | |

Partial unique index on `(project_id)` where `status IN ('queued','running')`.

### content_topics (C1; `action_id` is written from C3)

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| name | text | |
| origin | text enum | `build`, `user`, `fan_out` |
| intent | text null | Existing keyword intent values |
| status | text enum default `active` | `active`, `accepted`, `rejected`, `merged` |
| merged_into_topic_id | text null | Plain id, no foreign key: the Every App move inserts in rowid order, the Postgres copy reads in primary-key order, and neither guarantees that a merge target comes first. Topics are never deleted one by one, only with their project, so it cannot dangle. Set only with status `merged`, to a topic of the same project. The merged row is kept so action links survive |
| pinned | boolean default false | |
| edited_by_user | boolean default false | |
| recommendation | text enum | `new_page`, `optimize`, `skip` |
| reason_key | text | |
| target_url | text null | |
| target_url_key | text null | |
| score | integer | |
| factor_demand, factor_difficulty, factor_competitor_gap, factor_fit, factor_ai_visibility, factor_confidence | real null | Null means missing |
| action_id | text null, FK n to growth_actions | |
| created_at, updated_at | text | |

- Unique index on `(action_id)`. A null value does not collide.
- Index on `(project_id, status, score)`.
- Pinned, rejected, accepted, merged and edited topics are never changed by a refresh.

### content_topic_keywords (C1)
One row per keyword per project. A keyword belongs to exactly one topic. A null `topic_id` means the keyword is set aside.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| keyword | text | Normalized with `normalizeKeyword` |
| topic_id | text null, FK n to content_topics | |
| is_main | boolean default false | |
| placement | text enum | `rule`, `model`, `user`. `user` is never moved by a refresh |
| set_aside_reason | text enum null | `competitor_brand`, `own_brand`, `off_offer`, `user` |
| search_clicks | integer null | |
| search_impressions | integer null | |
| search_position | real null | |
| search_from, search_to | text null | |
| created_at, updated_at | text | |

- Unique index on `(project_id, keyword)`.
- Index on `(topic_id)`.
- Volume, difficulty and intent are not stored here. They are joined from the existing `keyword_metrics` table by project, keyword and market.

### content_keyword_sources (C1)
Where each keyword came from. At least one row is mandatory when a keyword is saved.

| column | type | notes |
|---|---|---|
| keyword_id | text FK c to content_topic_keywords | |
| source | text enum | `search_console`, `search_volume`, `competitor`, `saved`, `fan_out`, `user` |
| detail | text default `''` | Competitor domain, otherwise empty |
| position | real null | |
| collected_at | text | |

Primary key `(keyword_id, source, detail)`.

### content_keyword_pages (C1)
Own pages that rank for a keyword. Replaced on each Search Console refresh.

| column | type | notes |
|---|---|---|
| keyword_id | text FK c to content_topic_keywords | |
| url_key | text | |
| url | text | |
| clicks | integer | |
| impressions | integer | |
| position | real | |

Primary key `(keyword_id, url_key)`.

### content_keyword_fetches (C1)
Log of competitor keyword fetches, so an empty result still counts as fetched and is not bought again.

| column | type | notes |
|---|---|---|
| project_id | text FK c | |
| competitor_domain | text | |
| location_code | integer | |
| language_code | text | |
| fetched_at | text | |
| row_count | integer | |

Primary key `(project_id, competitor_domain, location_code, language_code)`.

### content_plan_items (C3)
A topic that was accepted into the plan. Plan status (planned, writing, ready, published, dropped) is derived from the action and the content item. It is not stored.

| column | type | notes |
|---|---|---|
| id | text PK | |
| project_id | text FK c | |
| topic_id | text FK c to content_topics | Unique. One plan item per topic |
| author_user_id | text null | No foreign key. Set to null on account deletion |
| due_date | text | |
| placed_by | text enum | `rule`, `user`. `user` items stay when the calendar is refilled |
| created_at, updated_at | text | |

Index on `(project_id, due_date)`.

---

## Additive changes to existing tables

| table | column | PR | notes |
|---|---|---|---|
| content_recommendations (`src/db/content.schema.ts` and its pg mirror) | `closed_by_user` boolean, not null, default false | A1 | True when a person dismissed or completed the row. A refresh keeps such a row closed unless the problem has vanished and returned |

`GrowthJobPayload` gains five kinds (`actionRecheck`, `citedPageCheck`, `impactCapture`, `growthAnalysis`, `topicBuild`). `growth_jobs.kind` is already free text, so this needs no schema change. Credit features `growth_analysis` (B1), `outreach_draft` (A5) and `content_topics` (C1) are configuration, not tables.

---

## Foreign-key cycle check

The migration script for the Postgres move assumes there are no foreign-key cycles. The edges among the new tables and the existing tables they touch are:

- `growth_action_sources` to `growth_actions`
- `growth_action_sources` to `cited_pages` (A5), `content_topics` (C3)
- `growth_action_targets`, `growth_action_evidence`, `growth_action_events`, `growth_action_baselines` to `growth_actions`
- `growth_action_evidence` to `growth_action_sources`
- `growth_action_measurements` to `growth_action_baselines` and `growth_action_targets`
- `content_topics` to `growth_actions`
- `content_topic_keywords` to `content_topics`; `content_keyword_sources`, `content_keyword_pages` to `content_topic_keywords`
- `content_plan_items` to `content_topics`
- `growth_analysis_inputs`, `growth_analysis_actions` to `growth_analyses`; `growth_analysis_actions` to `growth_actions`
- `growth_actions` to `content_items` (existing)
- `ai_fan_out_queries` to `ai_observations` (existing)
- Existing tables referenced only as targets: `projects`, `ai_prompts`, `content_recommendations`, schema recommendations, audits, `brand_analysis_statements`, `ai_observations`

Result: the graph is acyclic. Specific points:

- `growth_actions` has no foreign key to `content_topics`. Only `content_topics.action_id` points the other way. That one-way edge is what avoids a cycle.
- `growth_actions.last_event_id` has no foreign key. A foreign key to `growth_action_events` would form a cycle with `growth_action_events.action_id`.
- `content_topics.merged_into_topic_id` has no foreign key either, so the table has no self-reference. The Every App move inserts one row per statement in rowid order with no deferred checks, and the Postgres copy reads in primary-key order, so a topic merged into a later topic would fail a foreign key. The existing self-references (`revises_item_id`, `parent_id`) normally point to earlier rows; a merge has no such order.
- `growth_action_sources.topic_id` (C3) and `content_topics.action_id` do not form a cycle, because the sources row points at the topic and the action, and the topic points only at the action.

## Per-user columns

Every column that holds a user id ends in `user_id`:

| table | column |
|---|---|
| growth_settings | analysis_enabled_by_user_id |
| growth_actions | assignee_user_id, created_by_user_id |
| growth_action_events | actor_user_id |
| growth_analyses | created_by_user_id |
| content_topic_builds | created_by_user_id |
| content_plan_items | author_user_id |

None has a foreign key. An Every App member may have no `user` row yet, and Cloudflare Access and local modes have no member table. Account deletion handling:

- `assignee_user_id`, `author_user_id` and `analysis_enabled_by_user_id` are set to null.
- `actor_user_id` and `created_by_user_id` are set to the deleted-user marker.
- A schedule stays on after its enabler is deleted.

The assignee is validated against current members on write. When the member list loads successfully, assignees who have left are cleared.

## Tables mentioned elsewhere in the design

Every new table the rest of the design mentions is defined above: `growth_settings`, `growth_actions`, `growth_action_sources`, `growth_action_targets`, `growth_action_evidence`, `growth_action_events`, `growth_action_baselines`, `growth_action_measurements`, `cited_pages`, `cited_page_competitors`, `growth_analyses`, `growth_analysis_inputs`, `growth_analysis_actions`, `ai_fan_out_queries`, `content_topic_builds`, `content_topics`, `content_topic_keywords`, `content_keyword_sources`, `content_keyword_pages`, `content_keyword_fetches`, `content_plan_items`. Existing tables the design reads or links to and does not change (except `content_recommendations`): `projects`, `content_items`, `ai_prompts`, `ai_observations`, `ai_sources`, `keyword_metrics`, schema recommendations, audits and `audit_issues`, `brand_analysis_statements`, `growth_jobs`. `audit_issues` gets no status column and no new foreign keys, so the audit worker needs no change.

---

## State machines

### Action status (`growth_actions.status`)

Statuses: `proposed`, `open`, `in_progress`, `done`, `measured`, `dismissed`, `no_longer_applies`.

| From | To | Who |
|---|---|---|
| proposed | open | user, agent, MCP |
| proposed | dismissed | user, agent, MCP, or a dismissal at the source |
| proposed | done | only when a person marked it done at the source |
| proposed | no_longer_applies | system |
| no_longer_applies | proposed | system, when the problem is back |
| open to in_progress, and back | | user. Starting a next step moves open to in_progress |
| open, in_progress | done | user, or system when the problem is resolved |
| open, in_progress | dismissed | user, or a dismissal at the source |
| done | measured | system (D1), on the first `compared` measurement |
| done, measured, dismissed | open | user reopen |
| done, measured | open | system, when a resolved problem reappears |
| dismissed | proposed | system, under the return rule |

Rules:

- Each change runs as one batch: update the action where `status` equals the expected "from" value and set `last_event_id`; insert the event from the action row where `last_event_id` matches; write sources and baseline under the same guard. Afterwards the writer looks for its event row. If it is missing, it re-reads the status and retries once from the new status when that transition is legal, otherwise the action is listed in `skipped` and the call does not fail.
- Return rule: dismissal stores `dismissed_opportunity`. `reappeared` always needs `problem_resolved_at` to be set, and then the problem is detected again or its source is open again. Without it, only `opportunity_rose` returns a dismissed action. The action returns to `proposed` only when the system level is at least one step higher (`opportunity_rose`), or `reappeared` holds. A `done` or `measured` action returns to `open` (not `proposed`) only when `problem_resolved_at` is set and the problem is detected again or its source reopened by itself (`reappeared`); its baselines, measurements and events are kept. "Still detected" without a prior resolution (`problem_resolved_at` null) never reopens an action. The reason is stored in `return_reason` and shown.
- `problem_resolved_at`: Set to the sync or re-check time, in the same batch, when the action has at least one source and all of them are `resolved`, or when a technical re-check no longer finds the problem. A removed source that was never resolved blocks it, because a deleted finding proves nothing; only a source resolved before its deletion counts. `closed` and `withdrawn` never set it. Cleared when the action returns or is reopened, by the system or a user.
- "Still detected" is derived, not a status: status is `done` or `measured`, a source is `open`, `detected_at` is later than `done_at`, and `problem_resolved_at` is null.
- Completing an action creates a `growth_action_baselines` row. A second completion marks the old baseline superseded and turns its pending measurements into `not_enough_data` with reason `reopened`.
- Follows FR-211 and FR-107.

### Source state (`growth_action_sources.state`)

`open`: still reported. `closed`: a person closed it. `resolved`: the problem is gone. `withdrawn`: no longer reported but not solved. "Removed" is derived from a null foreign key. An analysis signal is `resolved` only after a full read measured its target as healthy, except for a kept Content action, where it is only `withdrawn` (solved means published). A drop is `resolved` when its value is back at the stored reference, and bot errors when the pages are read without errors again (research.md, "Solved drops and bot errors"); otherwise both are only `withdrawn`. A failed, skipped or cut-off read resolves nothing, and a solved import finding decides over a signal of the same problem (every type but `optimize`).

Content recommendations map as follows:

| Type | resolved when | withdrawn when |
|---|---|---|
| write, publish | the linked item is `published` or `tracked` | any other closure. If an unpublished item exists, a kept action moves to `in_progress` and gets `content_item_id` |
| index | item is `submitted` or `indexed` | otherwise |
| optimize | a published revision exists, or the page is cited | otherwise |
| sponsor | never | the candidate is gone |

Schema recommendations: stages `generate` and `deploy` are `open`, `recheck` and `dismissed` are `closed`, `resolved` is `resolved`.

Effect on the action:

- All sources resolved: a kept action becomes `done` with `resolved_automatically`; a proposed one becomes `no_longer_applies`.
- All sources withdrawn or removed: a proposed action becomes `no_longer_applies`; a kept one stays and is labelled "No longer reported" or "Removed".
- A person closed it at the source: the action follows, attributed to that person.

Follows FR-212: for content, "resolved" means published, and a withdrawn recommendation never completes a kept action.

### Write-through to the source

| Source | action dismissed | action done | action reopened |
|---|---|---|---|
| content recommendation | status `dismissed`, `closed_by_user` true | status `done`, `closed_by_user` true | status `open`, `closed_by_user` false |
| schema recommendation | `dismissed` from an open stage | `recheck` with `deployed_at` set, from `generate` or `deploy`. No check starts. The UI shows "Deployed, awaiting re-check" | `deploy` if markup exists, else `generate`; clears `deployed_at` and `resolved_at`; only if no other open row has the same key |
| audit issue, cited page, brand statement, analysis signal | nothing | nothing | nothing |

Sync uses the same source writes.

- (a) When the system returns an action, the source is reopened in the same batch.
- (b) When a content recommendation is open while its action is `dismissed`, `done` or `measured`, and no return condition holds, sync closes it again: `dismissed` for a dismissed action, else `done`, with `closed_by_user` true. No event is written. Only a recommendation whose source was already closed or withdrawn is closed again; a new finding stays open. (b) does not apply to schema recommendations or audit issues, which show "still detected". `ContentService.listRecommendations` calls `syncActionsQuietly` first, so the Content list never shows a row its action has closed.

Follows FR-210: the schema "deployed, awaiting re-check" step and the content dismiss and done write path.

### Re-check (`growth_actions.recheck_status`, A4)

`queued` to `running` to cleared, with `recheck_outcome` set to `resolved`, `still_detected` or `failed`. A failed re-check leaves the action status unchanged and stores the reason in `recheck_message`. A page that could not be read, redirected, needs JavaScript, was cut off or where the check does not apply fails it. A dead re-check is cleared on read with outcome `failed`, by stale takeover on `recheck_id` and `recheck_started_at`.

### Analysis (`growth_analyses.status`)

`queued` to `running` to `completed`, `partial` or `interrupted`. `interrupted` to `queued` on resume. `skipped` is final and is written only by the schedule. A failed job or stale takeover sets `interrupted` with the error code. `INSUFFICIENT_CREDITS` also ends in `interrupted` with results kept, so an analysis never writes `partial_reason` `credits`. Resume repeats the free steps and skips proposals whose `text_source` is already `model`.

### Topic (`content_topics.status`)

`active` to `accepted`, `rejected` or `merged`. `accepted` and `rejected` return to `active`. `merged` is final: the row stays so existing action links survive. Accepting creates exactly one Content or Optimize action, as `open`, and one plan item. If the linked action is still `proposed`, accepting moves it to `open`.

Un-accepting is `removePlanItem` (and the MCP operation `unaccept` of `update_content_topic`, C3). It deletes the plan item, sets the topic back to `active` and refills the calendar. The action is unchanged and the topic keeps `action_id`, so accepting again links the same action. The user can dismiss the action separately. A started article is not touched.

### Topic build (`content_topic_builds.status`)

`queued` to `running` to `completed`, `partial` or `interrupted`. All three end states are final. A build is not resumed: a new build is the resume, because saved metrics and logged competitor fetches are still current and are not bought again. Model grouping may run again in a new build.

- `partial`: finished with the cap reached, credits exhausted, or a source or model failure. `partial_reason` holds which.
- `interrupted`: the job could not start, failed unexpectedly, or was taken over by `growthJobStopped(env, instance_id, created_at)`. `error` holds the code.
- One active run per project (the partial unique index). Stale takeover runs on `getContentTopics`, `get_content_topics`, `estimateTopicBuild` and before a start.

### Measurement (`growth_action_measurements.status`)

`pending` to `compared` or `not_enough_data`. The first `compared` row moves the action from `done` to `measured`. Provisional Search Console values are replaced once `search_finalized_at` is set.

### Cited page check (`cited_pages.check_status`)

`unchecked` to `checked` or `unreadable`. A page older than 30 days is checked again. An `unreadable` page never produces a proposal. A later check that finds the brand moves the source to `resolved`.

---

## Validation rules

Each rule lists the requirement it comes from, as numbered in spec.md.

| Rule | FR |
|---|---|
| Action types are exactly Content, Optimize, Outreach, Technical, Schema, Indexing, Facts and Other | FR-201 |
| A user-created action may have empty evidence. The user must set opportunity and effort | FR-201 |
| Only current members of the organization are selectable as assignees. The assignee is validated on write | FR-001 |
| A missing value is never shown as 0. Columns are nullable, the UI shows "no data", CSV cells are empty | FR-005 |
| Candidates without evidence are never shown or written | FR-104 |
| An analysis writes at most 10 new proposals by default and up to three top steps | FR-113 |
| The FR-113 limit does not apply to imported findings | FR-221 |
| A failed re-check leaves the status unchanged and shows why | FR-216 |
| An accepted topic creates exactly one Content or Optimize action, linked both ways. `content_topics.action_id` is unique | FR-305 |
| Each keyword belongs to exactly one topic. `content_topic_keywords` is unique on `(project_id, keyword)`, with a null `topic_id` meaning set aside | FR-311 |
| Absence of fan-out queries is shown as "not collected" and excluded from counts | FR-402 |
| Every status change records who or what made it, and when | FR-211 |
| One source row maps to exactly one action. The same problem on one target is one action regardless of source | FR-204, FR-213 |
| Audit issues group per issue type and host, up to 25 pages saved as targets | FR-214 |
| Text edits freeze title, theme, reason and steps. Rating edits freeze opportunity and effort. Score, factors, evidence and targets keep refreshing | FR-203 |
| A user's cited-page class is never overwritten by a rule | FR-217 |
| One analysis may be active per project | FR-103 |
| The model never supplies numbers. Model output fills only title, reason (when `text_edited_at` is null), summary and drafts | FR-106 |
| Paid steps need a confirmed cap. The estimate is recomputed on the server and the run stops before a call that would pass the cap | FR-102, FR-205 |
| Scheduled analysis requires `analysis_cap_usd` when the interval is not `off` | FR-505 |
| Measurement windows are whole UTC days, minimum sample per side as in research.md R13, and no paid collection is started | FR-501 to FR-504 |

### Spec status

Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

The change list is in `plan.md`.
