# Contract: Rule Kinds, Evaluation and Presets

Pure code in `src/shared/monitoring/` (`rules.ts`, `evaluate.ts`, `presets.ts`, `health.ts`). No I/O: the evaluator receives the measurements and rules and returns findings, and the service turns findings into incidents.

## Evaluator interface

```text
evaluate(input) → Finding[]

input:
  rule:           ThresholdRule row (data-model.md)
  current:        MetricSnapshot[] for the run being evaluated (complete or partial)
  comparison:     MetricSnapshot[] for the rule's comparison (previous period, baseline window, previous snapshot)
  assets:         MonitoredAsset[] and domain marks needed by the kind
  changes:        BacklinkChange[] for backlink kinds (window_days back)
  now, timezone

Finding:
  incidentKey     kind:scope_type:scope_key
  scopeType, scopeKey, assetId?
  fires: boolean  // false = evaluated with complete data and the condition is not met (may resolve)
  currentValue, baselineValue, delta
  comparison, comparisonStart, comparisonEnd
  evidence[]      { kind, label, valueText, href?, backlinkChangeId? }
  titleParams     values for the fixed title template
```

An evaluator returns no finding for a scope (neither firing nor clear) when:

- that scope's current measurement is not `complete` (FR-043, FR-053),
- the minimum sample is not met (the dashboard shows "volume too low to alert"),
- no comparison data exists yet (baseline only), or
- for `rank_band_exit` and `rank_drop_positions` with a not-found reading, the previous successful reading was also the first not-found (R3 confirmation).

A scope with no finding leaves its incident unchanged.

The service applies the gates before calling evaluators:

- profile `grace_until`,
- the schedule's `baseline_run_id` equal to the current run (no incidents from the first run),
- the rule `enabled` setting,
- rule `muted_until`, which only suppresses notifications; evaluation still runs.

## Rule kinds

| Kind | Area | Metric / scope | Fires when |
|---|---|---|---|
| `page_noindex` | technical | `noindex` / page | a priority page has `noindex` in meta or `X-Robots-Tag` (state), and the previous complete check did not |
| `canonical_changed` | technical | `canonical_target` / page | a priority page's canonical points to another URL (state) |
| `robots_blocks_key_page` | technical | `robots_blocked` / page | robots.txt disallows a priority page or `/` for Googlebot or `*` |
| `indexable_drop_pct` | technical | `indexable_pages` / project | decrease ≥ threshold % vs the previous snapshot |
| `server_error_key_page` | technical | `http_status` / page | home or money page returns 5xx on the run's retry as well |
| `server_error_share` | technical | `server_error_share` / project | share of checked pages with 5xx > threshold % |
| `home_redirect_host` | technical | `final_host` / page | home page final host differs from the project domain |
| `sitemap_drop_pct` | technical | `sitemap_urls` / project | sitemap unreachable, or URL count decrease ≥ threshold % |
| `rank_drop_positions` | rankings | `position` / keyword | previous position ≤ 10 and drop ≥ threshold positions |
| `rank_band_exit` | rankings | `position` / keyword | previous position ≤ band A and current > band B (threshold_value = B; A = 3 for critical, 10 for warning by preset) |
| `gsc_clicks_drop_pct` | traffic | `organic_clicks` / project | decrease ≥ threshold % vs previous period, comparison clicks ≥ minimum sample |
| `ga_conversions_drop_pct` | traffic | `organic_key_events` / project | decrease ≥ threshold % vs previous period, minimum sample met |
| `backlink_domain_lost_marked` | backlinks | domain | a domain marked watched is lost (critical) or one marked important or above the quality rank is lost (warning) |
| `backlink_domains_lost_count` | backlinks | project | ≥ threshold non-excluded referring domains lost within `window_days` (US2 scenario 5) |
| `backlink_important_lost_count` | backlinks | project | ≥ threshold important domains lost within `window_days` |
| `backlink_domains_lost_share` | backlinks | `referring_domains` / project | lost domains in `window_days` / domains at window start > threshold % |
| `backlink_page_dofollow_lost` | backlinks | page | ≥ threshold dofollow links to a priority page lost within `window_days` |
| `backlink_page_links_drop_pct` | backlinks | page | in-sample live links to a priority page drop ≥ threshold % vs previous snapshot |
| `backlink_spam_spike` | backlinks | project | new links with spam score ≥ 40 in one run ≥ threshold |
| `perf_threshold` | performance | `lcp_ms` / `inp_ms` / `cls` / page | any metric above its threshold (three thresholds per severity, stored as three rules with `metric` set) |
| `ai_visibility_drop_points` | ai_visibility | `brand_visibility` / project or prompt group | drop ≥ threshold points in each of the last two runs vs the run before them |
| `ssl_expiry_days` | technical | `ssl_days_left` / project | days left < threshold |
| `source_disconnected` | traffic | project | GSC or GA token error or revoked access (system rule, always on, warning) |
| `credit_limit_reached` | technical | project | a paid run was skipped for `project_limit` or `insufficient_credits` (system rule, warning) |

Excluded domains are dropped before any backlink evaluator runs (FR-033). System rules are not editable and are not part of presets.

## Incident application (service, not pure)

For each finding, inside one transaction per project run:

1. `fires` and an open incident with `incident_key` exists:
   - Update the values, `last_seen_at`, the evidence and `last_run_id`.
   - If the severity rises, set it, write an `escalated` event, and queue an escalation notification unless muted.
2. `fires`, no open incident, but a resolved one with `resolved_at` within `cooldown_hours`: reopen it to `detected`, write a `reopened` event, and queue a new-incident notification unless muted.
3. `fires`, otherwise: insert with the default assignee (the first responsible member), write `detected` and `assigned` events, and queue notifications.
4. Not `fires`, and an open incident exists: resolve it with `recovered` and `resolved_value`, write a `resolved` event, and queue a recovery notification unless muted.

When both severities of a kind fire for one scope, only the critical finding is applied.

## Presets

Values per preset are `critical / warning`. Columns not shown are the same in all presets: cooldown 168 h for traffic and backlinks, 72 h for rankings, 24 h for technical; window 7 days for traffic; minimum samples as listed.

| Kind | small_business | ecommerce | b2b | local_business | agency |
|---|---|---|---|---|---|
| `page_noindex` | on / — | on / — | on / — | on / — | on / — |
| `indexable_drop_pct` | 5 / 3 | 5 / 3 | 5 / 3 | 5 / 3 | 5 / 3 |
| `server_error_key_page` | on / — | on / — | on / — | on / — | on / — |
| `server_error_share` | — / 1 | — / 1 | — / 1 | — / 1 | — / 1 |
| `robots_blocks_key_page` | on / — | on / — | on / — | on / — | on / — |
| `sitemap_drop_pct` | — / 20 | — / 10 | — / 20 | — / 20 | — / 10 |
| `rank_drop_positions` | 5 / 3 | 5 / 3 | 5 / 3 | 5 / 3 | 5 / 3 |
| `rank_band_exit` (B) | 10 / 20 | 10 / 20 | 10 / 20 | 10 / 20 | 10 / 20 |
| `gsc_clicks_drop_pct` (min clicks) | 30 / 15 (50) | 30 / 15 (100) | 30 / 15 (50) | 30 / 15 (30) | 30 / 15 (100) |
| `ga_conversions_drop_pct` (min key events) | 25 / 15 (20) | 25 / 15 (50) | 25 / 15 (20) | 25 / 15 (10) | 25 / 15 (50) |
| `backlink_domain_lost_marked` | on / on | on / on | on / on | on / on | on / on |
| `backlink_domains_lost_count` (7 d) | 4 / — | 4 / — | 4 / — | 3 / — | 4 / — |
| `backlink_important_lost_count` (7 d) | 3 / — | 3 / — | 3 / — | 3 / — | 3 / — |
| `backlink_domains_lost_share` (30 d) | 10 / 5 | 10 / 5 | 10 / 5 | 10 / 5 | 10 / 5 |
| `backlink_page_dofollow_lost` (7 d) | 3 / — | 3 / — | 3 / — | 3 / — | 3 / — |
| `backlink_page_links_drop_pct` | — / 20 | — / 20 | — / 20 | — / 20 | — / 20 |
| `backlink_spam_spike` | — / 20 | — / 50 | — / 20 | — / 20 | — / 50 |
| `perf_threshold` LCP s / INP ms / CLS | 4 · 500 · 0.25 / 2.5 · 200 · 0.1 | same | same | same | same |
| `ai_visibility_drop_points` | 10 / 5 | 10 / 5 | 10 / 5 | 10 / 5 | 10 / 5 |
| `ssl_expiry_days` | 14 / 30 | 14 / 30 | 14 / 30 | 14 / 30 | 14 / 30 |

The spec's quality-domain warning ("loss of one quality domain") is `backlink_domain_lost_marked` at warning severity, firing for a domain marked important or with rank ≥ 30 (the 0–100 rank scale the collector requests; 300 on the 0–1000 scale). That rank is a fixed constant in this version.

## Health score

`computeHealth(openIncidentsByArea, coveredAreas, capIncident?) → { score, areas, capIncidentId }`, following research.md R16 and spec FR-080 to FR-082. Bands are in `HEALTH_BANDS`: 0–49 poor, 50–59 needs attention, 60–79 good, 80–100 very good.
