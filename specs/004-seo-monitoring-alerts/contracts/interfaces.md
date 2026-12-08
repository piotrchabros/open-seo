# Contract: Server Functions, MCP Tools and Internal Hooks

Every project function goes through `requireProjectContext`. Every organization-wide function uses `requireAuthenticatedContext` and filters by the active organization. Inputs are validated with Zod schemas from `src/types/schemas/monitoring.ts`.

## Server functions (`src/serverFunctions/monitoring.ts`)

### Configuration (project)

| Function | Method | Input beyond `projectId` | Output | Cost |
|---|---|---|---|---|
| `getMonitoringSetup` | GET | — | profile, schedules, assets, responsible members, rules (with `edited`), domain marks, source availability (`gscConnected`, `ga4Connected`, `rankTrackerKeywords`, `aiTracker`), suggestions (top pages, top keywords; FR-012), `emailAvailable` | Free |
| `estimateMonitoringCost` | POST | draft `{ monitors: {type, enabled, frequency}[], priorityKeywordIds[], priorityPageCount, watchedDomainCount }` | `{ perMonitor: {type, monthlyCredits, monthlyUsd, note}[], totalMonthlyCredits, totalMonthlyUsd, exceedsLimit, limit }` (FR-090) | Free |
| `saveMonitoringSetup` | POST | `{ enabled, timezone, preset, monthlyCreditLimit?, monitors[], responsibleUserIds[1..], estimateSeen: { totalMonthlyCredits } }` | the setup | Free. Refused with `ESTIMATE_STALE` when the recomputed estimate differs from `estimateSeen`, and with `PROJECT_LIMIT_EXCEEDED` when it exceeds the limit (US1-1, US1-2) |
| `saveMonitoredAssets` | POST | `{ pages: {url, isMoneyPage, priority}[], keywordIds[], keywordGroups[], promptGroups[] }` | assets | Free. Validates URLs with `validatePageUrl` and same-site; new keyword ids must belong to the project's tracker; untracked keywords go through `addRankTrackingKeywords` first |
| `saveBacklinkDomainMarks` | POST | `{ marks: {domain, mark \| null}[] }` | marks | Free |
| `saveThresholdRule` | POST | `{ ruleId, thresholdValue?, minimumSample?, cooldownHours?, enabled?, mutedUntil? }` or `{ resetToPreset: true }` | rule | Free |
| `runMonitorNow` | POST | `{ monitor, maxCostCredits }` | `{ runId }` | Paid monitors charge up to `maxCostCredits` (FR-003) |

### Dashboards and incidents

| Function | Method | Input | Output |
|---|---|---|---|
| `getProjectMonitoringDashboard` | GET | `projectId` | health (score, areas, cap incident, band), per-area key metrics `{metric, value, previous, deltaPct, freshness, stale, lowVolume}`, active incidents (top 20), recent changes, recommended next steps (FR-070) |
| `getAgencyMonitoringDashboard` | GET | `sort?: 'critical' \| 'health' \| 'drop'` | rows per monitored project in the active organization `{projectId, name, score, criticalOpen, warningOpen, largestDrop, staleMonitors[], lostDomains7d, rankDrops7d, creditsUsedMonth, creditsProjectedMonth}` plus `recentlyResolved[]` (FR-071) |
| `listIncidents` | GET | `projectId?, severity?[], area?[], status?[], from?, to?, assignee?: userId \| 'me' \| 'none', cursor?` | page of incidents (FR-072) |
| `getIncident` | GET | `projectId, incidentId` | incident with evidence, events, linked action, assignable members |
| `updateIncident` | POST | `projectId, incidentId, status? (not 'resolved' except manual close), assigneeUserId? \| null, mutedUntil? \| null` | incident. The assignee must be in `listAssignableMembers` |
| `createActionFromIncident` | POST | `projectId, incidentId` | `{ actionId, alreadyExists }` (FR-057, R15) |
| `listBacklinkChanges` | GET | `projectId, kind?[], domain?, targetUrl?, from?, to?, cursor?` | page of changes (FR-032) |

### Notifications (organization)

| Function | Method | Input | Output |
|---|---|---|---|
| `listMonitoringNotifications` | GET | `cursor?` | the caller's notifications in the active organization, with incident summaries and `unreadCount` |
| `markNotificationsRead` | POST | `ids[] \| 'all'` | `{ unreadCount }` |
| `getNotificationPreferences` / `saveNotificationPreferences` | GET/POST | `{ inApp, email, weeklyDigest }`, `subscribedProjectIds[]` | preferences |

## MCP tools (`src/server/mcp/tools/monitoring-tools.ts`)

All tools use `withMcpProjectAuth` (project tools) or the organization scope of the MCP auth (list without `projectId`). Output schemas spread `optionalMetaOutputSchema` and allow extra fields (`output-schema-contract.test.ts`). None costs credits.

| Tool | Read-only | Input | Output |
|---|---|---|---|
| `get_monitoring_summary` | yes | `projectId` | enabled monitors with frequency, last success and stale flags; health score with areas and cap reason; open incident counts by severity and area |
| `list_monitoring_incidents` | yes | `projectId?, severity?, area?, status?, assignee?, limit≤50, cursor?` | incidents `{id, projectId, title, severity, status, area, detectedAt, lastSeenAt, assignee, actionId}` |
| `get_monitoring_incident` | yes | `projectId, incidentId` | full incident: values, comparison basis, source, evidence, suggested fix, events |
| `get_backlink_changes` | yes | `projectId, kind?, domain?, since?, limit≤100` | changes with domain mark |
| `update_monitoring_incident` | no | `projectId, incidentId, status?, assigneeUserId?, mutedUntil?` | the incident |
| `create_action_from_incident` | no | `projectId, incidentId` | `{ actionId, alreadyExists }` |

Agents cannot enable monitoring or edit monitors, assets, rules or limits (FR-096). The in-app AI Agent gets the read-only tools through `samChatTools.ts`, and the two write tools with its usual approval. **Plugin**: one patch bump of the three plugin manifests in the PR that adds these tools.

## Internal hooks

| Hook | Called from | Effect |
|---|---|---|
| `runScheduledMonitoring(env)` | `scheduled` `*/5` branch in `src/server.ts` | claims due `monitor_schedules`, creates `monitor_runs`, starts `MonitorRunWorkflow` (R1) |
| `MonitoringService.onRankRunCompleted(runId)` | final step of `RankCheckWorkflow` | snapshots plus evaluation for the rankings monitors when the project has monitoring on (R3). No-op otherwise |
| `MonitoringService.onAiRunCompleted(runId)` | final step of `AiVisibilityWorkflow` | same for AI Visibility (R9) |
| `MonitoringService.onMemberRemoved(orgId, userId)` | existing organization member removal path | removes responsible-member and subscription rows; unassigns open incidents; warns when a project has no responsible member left (FR-059) |
| `purgeMonitoringHistory()` | `runDailyMaintenance` | retention (R17) |
| `sendMonitoringNotifications(runId)` | `notify` step of the workflows | inserts notifications and sends grouped Loops emails with idempotency keys (R13) |
| `sendWeeklyMonitoringDigest()` | `runDailyMaintenance`, Mondays in UTC (P3) | Loops event per opted-in member |

## Errors

The `AppError` codes added are `ESTIMATE_STALE`, `PROJECT_LIMIT_EXCEEDED`, `MONITOR_SOURCE_UNAVAILABLE` and `INVALID_ASSIGNEE`. The existing `INSUFFICIENT_CREDITS`, `FORBIDDEN` and `NOT_FOUND` keep their current client handling.
