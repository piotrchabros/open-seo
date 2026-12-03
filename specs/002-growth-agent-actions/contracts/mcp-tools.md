# Contract: MCP tools (FR-206)

This feature adds 15 MCP tools across 10 PRs. Stage is the delivery stage from the plan (1 = actions, 2 = analysis, 3 = content plan and fan-out, 4 = measurement and schedule). The PR ids are the ones in the plan's delivery order.

Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

## Shared rules

Every tool follows the same template as `submit-indexnow-urls.ts`, as in the 001 contract:

- `inputSchema` includes `projectId: projectIdSchema`.
- `outputSchema` is `z.looseObject({...,...optionalMetaOutputSchema})`.
- The handler is `withMcpProjectAuth`, which calls the same service as the app. No tool has logic of its own.
- The response comes from `mcpResponse` with `buildProjectMeta(…, "/p/<id>/<page>")`. The text content and the structured content carry the same rows.
- Annotations are `openWorldHint: false` and `destructiveHint: false` unless the table says otherwise.
- Lists take `limit` (at most 100) and `cursor`.
- Register each tool in `registerOpenSeoTools`.
- The actor recorded on every change is `mcp`, with the client's display-only `clientLabel`. It appears in the action history.

### Confirmation rules (R21)

- This applies to the tools this feature adds. Existing MCP tools keep their behavior (FR-205).
- Free status changes need no flag.
- A step that is visible outside the app, or that may cost money, uses preview-then-confirm. Without `confirm: true` the tool returns the effect and does nothing. With it, the tool runs.
- A paid run uses the existing `maxCostUsd` pattern. Without `maxCostUsd` the tool returns the estimate and starts nothing. With it, the server recomputes the estimate and refuses with `VALIDATION_ERROR` if the current estimate is higher. The comparison is `Math.round(costUsd * 1e6) > Math.round(maxCostUsd * 1e6)`. The message is "The estimate changed. Review the new cost before starting." MCP receives the full message. The same code applies to analysis, topic build and resume, as in `loadAiSourceMetrics`, LocalSeoService and RankTrackingService. `maxCostUsd` is only the refusal threshold: a larger value never raises the cap.
- A recurring paid run (the schedule) uses both a cap and `confirm`.
- A bulk change is not a confirmation. Changing many actions in one call is allowed because status changes are free and reversible.
- MCP elicitation is not used, because client support is uneven.

## Tools

| PR / stage | Tool | Inputs (beyond `projectId`) | Output (structured) | Annotations | Billing | Confirmation |
|---|---|---|---|---|---|---|
| A1 / 1 | `list_actions` | `view?, type?, status?, theme?, q?, limit?, cursor?` | rows and counts | readOnly | free | none |
| A1 / 1 | `get_action` | `actionId` | full action, with `nextStep {kind, tool, effect, requiresConfirmation}` and `baseline` (see notes) | readOnly | free | none |
| A2 / 1 | `create_action` | same fields as the app | `{ actionId, alreadyExists }` | not read-only | free | none |
| A2 / 1 | `update_action` | `actionId` or `actionIds[]`, `status?` (`open\|in_progress\|done\|dismissed`), `patch?` (fields below) | changed and skipped | not read-only | free | none |
| A4 / 1 | `run_action_step` | `actionId, step: submit_indexing\|recheck, confirm?` | `submit_indexing` and schema `recheck`: without `confirm`, a preview of the effect; with it, the result. Technical `recheck`: the result. | openWorld | free, except that a schema re-check may use rendering credits on hosted | `confirm: true` for `submit_indexing` and schema `recheck`; none for technical `recheck` |
| B1 / 2 | `run_growth_analysis` | `maxCostUsd?, resumeAnalysisId?` | without `maxCostUsd`: the estimate. With it: `{ analysisId }` | paid, not idempotent | paid (model text only; buys no third-party data) | `maxCostUsd` |
| B1 / 2 | `get_growth_analysis` | `analysisId?, limit?, cursor?` | status, summary, top steps, proposals, sources, missing sources, cost, history | readOnly | free | none |
| C1 / 3 | `build_content_topics` | `maxCostUsd?` | the estimate, or `{ buildId }` | paid | paid (keyword data and optional model grouping) | `maxCostUsd` |
| C1 / 3 | `get_content_topics` | filters, `topicId?`, paging | same values as the app and its CSV | readOnly | free | none |
| C2 / 3 | `update_content_topic` | same discriminated `action` input as the app (C3 adds `accept`, `move`, `capacity`, `unaccept`) | topic | not read-only | free | none |
| C3 / 3 | `get_content_plan` | `from?, to?` | plan items | readOnly | free | none |
| F2 / 3 | `get_fan_out_queries` | filters, paging | coverage and rows | readOnly | free | none |
| F2 / 3 | `add_fan_out_query` | `query` | `{ topicId, alreadyAdded }` | not read-only | free | none |
| D1 / 4 | `get_action_impact` | `actionId?` | comparisons | readOnly | free | none |
| D2 / 4 | `set_growth_analysis_schedule` (D-5, open) | `interval, capUsd?, confirm?` | a preview, or the saved schedule | not read-only | recurring paid | `confirm: true`, plus the cap |

Notes on individual tools:

- **`create_action`**: if the action's key already exists, the existing action is returned with `alreadyExists: true` and nothing is created. The user must set opportunity and effort, as in the app.
- **`get_action`**: `nextStep` names the tool to use next. For an action that is ready to start content, it names `generate_article` or `optimize_content`, called with the action's id as `actionId`. `nextStep.tool` names only a registered tool. Technical, Schema and Indexing return null until `run_action_step` ships in A4. `baseline` is added in A2 and is `{ doneAt, searchFinalizedAt, values[{ targetLabel, metric, weeks, beforeValue, beforeSample, reason }] } | null`. It is null until the action is done and its baseline is captured. After-values, `measured` and impact come in D1; A2 ships no checkpoint code. The same shape is returned by `getGrowthAction` in A3.
- **`update_action`**: `status` takes `open`, `in_progress`, `done` or `dismissed`. `proposed`, `measured` and `no_longer_applies` are system-only. From `proposed` a user can choose only `open` or `dismissed`. `patch` takes `title, theme, reason, steps, opportunity, effort, assigneeUserId (nullable), dueDate (nullable)`, plus `draftMarkdown (nullable, at most 10,000)` from A5 for Outreach, and `targets` for one action that has none, with at least one field and no status. The last write wins for fields. A bulk call returns which actions changed and which were skipped, each with a reason. An illegal status change for one item is reported as skipped, not as an error for the whole call.
- **`run_action_step`**: `confirm: true` is required for `submit_indexing` (visible to search engines) and for a schema `recheck` (may use rendering credits on hosted). A technical `recheck` runs without it, because it is free and only reads the user's own pages. `generate_article` and `optimize_content` take an optional `actionId`, start the action's own content and set it in progress. That extends existing tools, so it needs no plugin bump.
- **`run_growth_analysis`**: `resumeAnalysisId` continues an interrupted run. It follows the same estimate-then-cap rule. A second start while a run is active returns `CONFLICT` with the running id.
- **`build_content_topics`**: C1 is usable over MCP only; C2 adds the app. This is intended. The estimate, `maxCostUsd` and cap rules are complete in C1.
- **`get_content_topics`**: `limit` and `cursor` page the topics and the set-aside keywords together, and the filters apply to the topics only. With `topicId` it returns one topic with its keywords, pages, cannibalization, prompts and brief.
- **`update_content_topic`**: from C3 it also accepts `accept`, `move`, `capacity` and `unaccept { topicId }`. `unaccept` calls the same service as the app's `removePlanItem`: it deletes the plan item, sets the topic back to `active` and refills the calendar. The action is unchanged and the topic keeps its `action_id`, so accepting again links the same action. A started article is not touched. The result is `{ topicId, actionId: string | null }`. That extends an existing tool, so it needs no bump by itself.

## Plugin version bumps (R22)

One patch bump of all three `plugin.json` files (`plugins/openseo/.codex-plugin/plugin.json`, `plugins/openseo/.claude-plugin/plugin.json`, `plugins/openseo/.cursor-plugin/plugin.json`) per PR that adds tools, relative to `origin/main`. The starting version is 1.0.40. A later PR takes the next free patch above whatever main has by then. No shipped skill changes are planned, so no skill sync is needed.

| Gets a bump | Why |
|---|---|
| A1 | adds `list_actions`, `get_action` |
| A2 | adds `create_action`, `update_action` |
| A4 | adds `run_action_step` |
| B1 | adds `run_growth_analysis`, `get_growth_analysis` |
| C1 | adds `build_content_topics`, `get_content_topics` |
| C2 | adds `update_content_topic` |
| C3 | adds `get_content_plan` |
| F2 | adds `get_fan_out_queries`, `add_fan_out_query` |
| D1 | adds `get_action_impact` |
| D2 | adds `set_growth_analysis_schedule` |

That is 10 bumps. A3, A5, F0, F1, B0, B2 and B3 add no tools and get none.

## Chat (the AI Agent)

The read tools are added to the chat. The write tools are added with `needsApproval: true`: `create_action`, `update_action`, `run_action_step` and `run_growth_analysis`. Existing chat tools that start paid jobs (the D-1 list) and `mark_schema_deployed` also get `needsApproval: true`. Small metered lookups do not (defined in FR-205, listed in T087). `save_ai_visibility_tracker` starts a paid rating job and gets approval. B3 also checks `complete_ai_research_setup`, `run_ai_readiness_audit`, `check_schema_markup`, `load_source_domain_metrics`, `create_rank_tracker` and `add_rank_tracking_keywords`; any of them that starts or schedules paid work gets the same approval (as in plan.md B3 and research.md R19). The approval card names the effect or the cost. This lands in B3 and needs no new tool, so it needs no bump. Fallback: no write tool and no paid-job tool in the chat. The chat links to the app, which asks for confirmation. A chat-only tool, `propose_action`, writes nothing and returns a link to the prefilled action form. It is not an MCP tool and needs no bump. The user is told before B3 merges.

## Decisions

- **D-1. Existing chat tools that start paid jobs** (`run_site_audit`, `run_ai_visibility_check`, `run_rank_tracker`, `run_brand_analysis`, `set_ai_visibility_schedule`, `research_ai_visibility_prompts`) run without confirmation today, and B3 puts the chat in the main navigation. Approved 2026-12-03: these and `mark_schema_deployed` require approval, and small metered lookups stay as they are.
- **D-2. Existing MCP tools** (`submit_indexnow_urls`, `request_content_indexing`, `generate_article`, `optimize_content`) have no confirmation input. Approved 2026-12-03: they stay as they are, and confirmation applies only to the new `run_action_step` and the new paid tools (FR-205).
- **D-3. AI Agent naming and the beta gate.** The chat in this contract is the one B3 puts in the main navigation. Approved 2026-12-03: the visible name "SAM" becomes "AI Agent" and the gate is dropped, keeping the `/sam` URL.
- **D-5 (open, blocks D2). Default analysis cap.** `set_growth_analysis_schedule` needs a default cap. Set it after measuring 2-3 projects.

## Tests

Output-schema contract tests run automatically over every registered tool, so no per-tool round-trip test is needed. Each PR is checked with the verify-local-mcp flow: the new tools appear in `tools/list`, and a paid tool called without `maxCostUsd` or `confirm` does nothing.
