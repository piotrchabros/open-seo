# Quickstart: Validating SEO Monitoring and Alerts

This guide proves the spec's acceptance criteria end to end. For details, see [data-model.md](./data-model.md), [contracts/rules.md](./contracts/rules.md) and [contracts/interfaces.md](./contracts/interfaces.md).

## Prerequisites

- `pnpm install`, then `pnpm db:generate` after schema changes, and `pnpm db:migrate:local` (D1). For Postgres, run `pnpm db:migrate:pg`.
- `.dev.vars` with DataForSEO credentials (for the paid monitors) and, optionally, `LOOPS_API_KEY` plus `LOOPS_MONITORING_ALERT_TEMPLATE_ID` (for email).
- A test project with a connected Search Console property, Rank Tracker keywords, and a site you control (to toggle `noindex` and 5xx).

## Automated checks

```bash
pnpm test src/shared/monitoring           # evaluators, presets, health score (pure, fixture-based)
pnpm test src/server/features/monitoring  # services through createTestDb: incident application, dedup, cooldown, isolation
pnpm test src/db                          # schema parity, migrations, project deletion cascade
pnpm test src/server/mcp                  # output-schema contract for the new tools
pnpm types:check && pnpm lint
```

Each scenario below has a service-level test with fixture measurements. The manual steps confirm the wiring.

## Scenarios

| # | Acceptance criterion | How to validate | Expected |
|---|---|---|---|
| 1 | Cost shown before enabling (SC-010, US1) | Open **Monitoring → Settings** in the project, enable rankings daily plus backlinks weekly | Per-monitor and total monthly credits are shown; Confirm is disabled until the estimate loads; a limit below the total blocks saving with `PROJECT_LIMIT_EXCEEDED` |
| 2 | First run is a baseline | `runMonitorNow` for each enabled monitor | Every schedule shows "baseline collected"; `alert_incidents` is empty |
| 3 | Lost link produces a diff and an alert (SC-001, US2) | Test: two backlink fixture runs where a domain marked watched disappears. Manual: mark a domain watched, then run backlinks twice with a stubbed provider response | `backlink_changes` has `lost_link` and `lost_domain`; one critical incident with link evidence |
| 4 | Capped link not reported as lost (FR-030a) | Test: a link present in run 1 and outside the 20-per-domain sample in run 2, while the domain stays live | `in_sample = false`, no `lost_link`, no incident |
| 5 | Noindex on a priority page (SC-002, US3) | Add `<meta name="robots" content="noindex">` to a money page and run indexation | Critical incident with a `directive` evidence row naming the page and source |
| 6 | Transient failure is not an incident | Make the page time out once and recover on retry | No incident; the page is `data_quality = complete` after the retry |
| 7 | Ranking drop (SC-003, US4) | Test: a rank fixture with position 3 then 12 | Critical `rank_band_exit` incident; with a failed reading instead, no incident |
| 8 | Incomplete GSC data (SC-006, US5) | Test: GSC fixture where non-final days are absent from the `dataState: "final"` response and the final 7 days show no drop | No incident; fewer than 7 final days gives `partial` and no incident |
| 9 | One problem, one notification (SC-004) | Re-run the failing indexation check 7 times | One incident, `last_seen_at` advancing, one `monitoring_notifications` row per recipient |
| 10 | Recovery closes and notifies (SC-005) | Remove the `noindex` and run again | Incident `resolved` / `recovered`, recovery notification sent |
| 11 | Cooldown reopen (FR-054) | Re-add `noindex` within the cooldown | The same incident id reopens with a `reopened` event |
| 12 | Assignment and Action (SC-008, US6) | In **Alerts**, assign the incident and click **Create action** | Assignee notified; Action exists with evidence and links back; incident `in_progress`; a second click returns `alreadyExists` |
| 13 | Evidence and source on every incident (SC-007) | Test: every rule kind's fixture produces evidence ≥ 1 and a source | Assertion over all kinds |
| 14 | Tenant isolation (SC-009) | Test: two organizations; call each server function and MCP tool with the other organization's ids | `FORBIDDEN` or `NOT_FOUND`; the agency dashboard and bell list only own projects; run `pnpm test:e2e:mcp-isolation` with the new tools added |
| 15 | Mute | Mute an incident until tomorrow and re-trigger it | Incident updates, no notification; after the date, notifications resume |
| 16 | Health score cap (FR-082) | Open critical incident on the home page | Score ≤ 59 and names the capping incident; cap lifts after resolution |
| 17 | Agent tools (FR-095, FR-096) | From an MCP client: `list_monitoring_incidents`, `get_monitoring_incident`, `create_action_from_incident` | Works for own projects; no tool exists to change configuration |
| 18 | Self-host | Run with `AUTH_MODE` self-host and no Loops key | Monitors run, the cost preview shows USD, email shows as unavailable, in-app notifications work |

## Scheduler check

With the dev server running, trigger the cron locally:

```bash
curl "http://localhost:<port>/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

Due `monitor_schedules` rows get a `monitor_runs` row and an advanced `next_check_at`. A second immediate call claims nothing.
