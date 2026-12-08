# Data Model: SEO Monitoring and Alerts

**Conventions** (both dialects, kept in parity by `src/db/schema-parity.test.ts`):

- Ids are `text` primary keys set to `crypto.randomUUID()`. Timestamps are ISO-8601 `text`.
- Enums are `text` validated by Zod constants in `src/types/schemas/monitoring.ts`, with no database check constraints.
- Every table carries `project_id` (FK `projects.id`, `ON DELETE CASCADE`) unless it hangs off a parent that does.
- Schema files are `src/db/monitoring.schema.ts` and `src/db/pg/monitoring.schema.ts`, with one generated migration per dialect.
- Writes respect the 100-bound-parameter limit per D1 statement by chunking.

## Enums

| Name | Values |
|---|---|
| `MONITOR_TYPES` | `indexation`, `rankings`, `rankings_priority`, `search_console`, `analytics`, `backlinks`, `performance`, `ai_visibility`, `ssl` |
| `MONITOR_FREQUENCIES` | `daily`, `weekly` (allowed per type: see FR-001) |
| `MONITOR_RUN_STATUSES` | `running`, `complete`, `partial`, `failed`, `skipped` |
| `SKIP_REASONS` | `plan_required`, `insufficient_credits`, `project_limit`, `source_disconnected`, `no_assets`, `paused` |
| `DATA_QUALITY` | `complete`, `partial`, `failed` |
| `AREAS` | `technical`, `rankings`, `traffic`, `backlinks`, `performance`, `ai_visibility` |
| `SCOPE_TYPES` | `project`, `page`, `keyword`, `keyword_group`, `prompt_group`, `domain` |
| `ASSET_TYPES` | `page`, `keyword`, `keyword_group`, `prompt_group`, `competitor` |
| `DOMAIN_MARKS` | `watched`, `important`, `excluded` |
| `BACKLINK_CHANGE_KINDS` | `new_link`, `lost_link`, `new_domain`, `lost_domain`, `anchor_changed`, `target_changed`, `follow_changed`, `broken`, `spam_spike` |
| `RULE_KINDS` | see research.md R11 and contracts/rules.md |
| `COMPARISONS` | `previous_period`, `baseline`, `previous_snapshot`, `absolute` |
| `OPERATORS` | `above`, `below`, `decrease_pct`, `increase_pct`, `decrease_points`, `increase_points`, `band_exit`, `state_is` |
| `SEVERITIES` | `critical`, `warning` |
| `PRESETS` | `small_business`, `ecommerce`, `b2b`, `local_business`, `agency` |
| `INCIDENT_STATUSES` | `detected`, `acknowledged`, `in_progress`, `resolved` (muted is `muted_until > now`, not a status, so a muted incident keeps its working status) |
| `RESOLUTION_REASONS` | `recovered`, `rule_removed`, `asset_removed`, `manual` |
| `INCIDENT_EVENT_KINDS` | `detected`, `updated`, `escalated`, `status_changed`, `assigned`, `muted`, `reopened`, `resolved`, `action_created` |
| `EVIDENCE_KINDS` | `http_response`, `directive`, `canonical`, `robots_rule`, `ranking`, `metric`, `backlink_change`, `url` |
| `NOTIFICATION_KINDS` | `incident_new`, `incident_escalated`, `incident_assigned`, `incident_recovered`, `system` |
| `SEVERITY_FILTERS` | `all`, `critical`, `off` |

The spec's `muted` status is modelled as `muted_until`. FR-051 says muting "can be set at any time", which a separate status would lose (after the mute you would not know whether the incident was acknowledged or in progress).

## Configuration

### `monitoring_profiles`: one per project (Monitoring Profile)

| Column | Type | Notes |
|---|---|---|
| `project_id` | text PK, FK | |
| `enabled` | integer/boolean | |
| `timezone` | text | IANA name; default from the project or `UTC` |
| `baseline_window_days` | integer | default 28 |
| `monthly_credit_limit` | integer null | null means no project limit |
| `preset` | text | `PRESETS` |
| `grace_until` | text null | no incidents before this (spec edge case: grace period) |
| `previous_rank_interval` | text null | restored on disable; also restored to the right level when the rankings frequency changes (R3) |
| `previous_ai_interval` | text null | restored on disable (R9) |
| `enabled_by_user_id`, `created_at`, `updated_at` | text | |

### `monitor_schedules`: one per project and monitor type

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `project_id` | FK | unique with `monitor` |
| `monitor` | text | `MONITOR_TYPES` |
| `enabled` | boolean | |
| `frequency` | text | `MONITOR_FREQUENCIES` |
| `next_check_at` | text null | index `(enabled, next_check_at)` for the due query |
| `last_success_at` | text null | drives staleness (US7, US8) |
| `baseline_run_id` | text null | first complete run; no incidents from it (US1-3) |
| `last_skip_reason` | text null | `SKIP_REASONS` |

### `monitored_assets` (Monitored Asset)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `project_id` | FK | |
| `type` | text | `ASSET_TYPES` |
| `url`, `url_key` | text null | `url_key` = `canonicalUrlKey(url)`; unique `(project_id, url_key)` for pages |
| `is_home`, `is_money_page` | boolean | home is created on enable |
| `rank_keyword_id` | text null, FK `rank_tracking_keywords.id` ON DELETE CASCADE | unique `(project_id, rank_keyword_id)` |
| `keyword_group` | text null | tag name used by the Rank Tracker |
| `ai_prompt_group` | text null | AI Visibility prompt group |
| `competitor_domain` | text null | phase 2 use, stored now for setup |
| `priority` | integer | 1 (highest) to 3 |
| `created_at` | text | |

Removing an asset closes its open incidents as `asset_removed` (spec edge case).

### `project_responsible_members` (clarification 2)

`project_id` FK, `user_id` text, `position` integer. PK `(project_id, user_id)`. Position 0 is the default assignee (FR-059). Membership is checked against `listAssignableMembers` on write. A member removal hook deletes the member's rows and unassigns their open incidents.

### `monitoring_subscriptions`

`project_id` FK, `user_id`. PK `(project_id, user_id)`. Opt-ins for non-responsible members (FR-060).

### `monitoring_notification_preferences`

| Column | Type | Notes |
|---|---|---|
| `organization_id`, `user_id` | text | PK |
| `in_app` | text | `SEVERITY_FILTERS`, default `all` |
| `email` | text | `SEVERITY_FILTERS`, default `critical` |
| `weekly_digest` | boolean | default false |

### `threshold_rules` (Threshold Rule)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `project_id` | FK | unique `(project_id, kind, severity)` |
| `kind` | text | `RULE_KINDS` |
| `area` | text | `AREAS` (derived from kind, stored for filtering) |
| `severity` | text | `SEVERITIES` |
| `metric`, `scope_type`, `comparison`, `operator` | text | fixed per kind, stored for display |
| `window_days` | integer null | |
| `threshold_value` | real | |
| `minimum_sample` | real null | |
| `cooldown_hours` | integer | |
| `preset_value` | real null | null when added manually; edited = `threshold_value <> preset_value` (US1-4) |
| `enabled` | boolean | |
| `muted_until` | text null | rule-level mute (FR-058) |
| `updated_at` | text | |

## Measurements

### `monitor_runs` (Monitor Run)

`id`, `project_id`, `monitor`, `trigger` (`scheduled`, `manual`, `rank_run`, `ai_run`), `status` (`MONITOR_RUN_STATUSES`), `started_at`, `finished_at`, `error_message`, `estimated_credits` integer null, `credits_used` integer default 0, `source_run_id` text null (the `rank_check_runs.id` or `ai_runs.id` it evaluated). Index `(project_id, monitor, started_at)`. The per-project monthly usage is `sum(credits_used)` over the current UTC month.

### `metric_snapshots` (Metric Snapshot)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `project_id` | FK | |
| `run_id` | FK `monitor_runs.id` CASCADE | |
| `metric` | text | e.g. `organic_clicks`, `indexable_pages`, `position`, `referring_domains`, `lcp_ms`, `brand_visibility`, `ssl_days_left` |
| `scope_type` | text | `SCOPE_TYPES` |
| `scope_key` | text | `project`, asset id, rank keyword id or domain |
| `asset_id` | text null FK SET NULL | |
| `collected_at` | text | |
| `period_start`, `period_end` | text null | windowed metrics (GSC, GA) |
| `value` | real null | null = no value (e.g. keyword not found) |
| `text_value` | text null | state metrics (directive, canonical target, final host) |
| `previous_value` | real null | |
| `sample_size` | real null | |
| `source` | text | `gsc`, `ga4`, `rank_tracker`, `dataforseo_backlinks`, `direct_fetch`, `dataforseo_lighthouse`, `ai_visibility`, `ct_log` |
| `data_quality` | text | `DATA_QUALITY` |

Index `(project_id, metric, scope_key, collected_at)`. Rules read the latest complete row and its comparison rows.

## Backlinks

### `monitored_backlink_domains`

`id`, `project_id`, `domain` (unique with project), `mark` text null (`DOMAIN_MARKS`), `rank` integer null, `backlinks_count` integer, `spam_score` integer null, `provider_first_seen` text null, `first_seen_run_id`, `last_seen_run_id`, `lost_run_id` null. A domain is lost when it is missing from the full referring-domain list of a complete run.

### `monitored_backlinks`

`id`, `project_id`, `domain_id` FK CASCADE, `source_url`, `target_url` (unique `(project_id, source_url, target_url)`), `anchor`, `dofollow` boolean, `is_broken` boolean, `spam_score` integer null, `provider_first_seen`, `provider_last_seen`, `first_seen_run_id`, `last_seen_run_id`, `lost_run_id` null, `in_sample` boolean. A link is lost only when the provider reports it lost or its domain is lost (R4, FR-030a). Leaving the sample sets `in_sample = false`, not lost.

### `backlink_changes` (Backlink Change)

`id`, `project_id`, `run_id` FK CASCADE, `kind` (`BACKLINK_CHANGE_KINDS`), `domain_id` FK, `backlink_id` FK null, `old_value` text null, `new_value` text null, `detected_at`. Index `(project_id, detected_at)`, `(project_id, kind)`. Spam spikes have `backlink_id` null and one row per spike, with the domains in `new_value` as a display string only. The domains themselves are also individual `new_link` rows.

## Incidents

### `alert_incidents` (Alert Incident)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `project_id` | FK | |
| `rule_id` | text null FK SET NULL | |
| `rule_kind`, `area` | text | |
| `incident_key` | text | `kind:scope_type:scope_key` (R12) |
| `scope_type`, `scope_key`, `asset_id` | text | `asset_id` FK SET NULL |
| `status` | text | `INCIDENT_STATUSES` |
| `severity` | text | |
| `title`, `description` | text | built from fixed templates, never from page content without escaping |
| `metric` | text | |
| `current_value`, `baseline_value`, `delta` | real null | |
| `comparison` | text | `COMPARISONS` |
| `comparison_start`, `comparison_end` | text null | "against what" (FR-052) |
| `source` | text | as `metric_snapshots.source` |
| `suggested_fix` | text | fixed text per kind |
| `detected_at`, `last_seen_at` | text | |
| `resolved_at`, `resolved_value`, `resolution_reason` | null | |
| `muted_until` | text null | |
| `assignee_user_id` | text null | |
| `action_id` | text null FK `growth_actions.id` SET NULL | |
| `last_run_id` | text FK SET NULL | |
| `notified_severity` | text null | the last severity notified; escalation sends only when it rises (FR-063) |
| `created_at`, `updated_at` | text | |

Indexes:

- Partial unique `(project_id, incident_key) WHERE status <> 'resolved'`.
- `(project_id, status, severity)`.
- `(assignee_user_id, status)`.
- `(project_id, incident_key, resolved_at)` for the cooldown lookup.

State transitions:

```text
            fire                      ack            act / Action created
  (none) ──────▶ detected ──────▶ acknowledged ──────▶ in_progress
                   │  ▲                │                    │
   complete & not  │  │ fire within    │                    │
   firing / rule   ▼  │ cooldown       ▼                    ▼
   or asset gone  resolved ◀──────────────────────────────────
```

- Any open state goes to `resolved` when a complete evaluation does not fire (`recovered`), or with `rule_removed`, `asset_removed`, or `manual` (a member closes it; it reopens if it fires again).
- `resolved` goes back to `detected` (event `reopened`) when the incident fires within `cooldown_hours` of `resolved_at`. After the cooldown a new incident is created.
- Severity only rises while open; it can fall on update without a notification.
- Muting sets `muted_until`. It does not change status, and it suppresses notifications only.

### `incident_evidence`

`id`, `incident_id` FK CASCADE, `kind` (`EVIDENCE_KINDS`), `label`, `value_text`, `href` null, `backlink_change_id` FK SET NULL null, `observed_at`. This holds the affected URLs and keywords and the observed proof (FR-052). It is replaced on each update, keeping at most 50 rows, with the full count in `incident.description`.

### `incident_events`

`id`, `incident_id` FK CASCADE, `kind` (`INCIDENT_EVENT_KINDS`), `actor_user_id` null (null = system), `from_value`, `to_value`, `created_at`. Append-only (FR-051).

## Notifications and score

### `monitoring_notifications`

`id`, `organization_id`, `project_id` FK, `user_id`, `kind` (`NOTIFICATION_KINDS`), `run_id` null, `created_at`, `read_at` null, `emailed_at` null. Unique `(user_id, run_id, kind)` makes grouping idempotent across workflow retries (FR-062). Kept 90 days.

### `monitoring_notification_incidents`

`notification_id` FK CASCADE, `incident_id` FK CASCADE. PK on both.

### `monitoring_health_scores` (Health Score)

`project_id` FK, `day` (`YYYY-MM-DD` in the profile time zone), `score` integer, `technical`, `rankings`, `traffic`, `backlinks`, `performance`, `ai_visibility` (integer null; null = area not covered), `cap_incident_id` text null. PK `(project_id, day)`. Upserted after each evaluation (R16).

## Changes to existing tables

- `growth_action_sources.kind` gains the value `monitoring_incident` (a code enum only; `GROWTH_ACTION_SOURCE_KINDS`).
- No column changes to `rank_tracking_configs`, `ai_trackers` or `growth_actions`.

## Tenant isolation

Every repository query filters by `project_id`, taken from `requireProjectContext` or `withMcpProjectAuth`. Organization-wide queries (agency dashboard, alert center, bell) join `projects.organization_id = activeOrganizationId`. Child tables (`incident_evidence`, `incident_events`, `monitoring_notification_incidents`) are reached only through a parent row already filtered by project. `src/db/projectDeletion.test.ts` must cover the new tables.
