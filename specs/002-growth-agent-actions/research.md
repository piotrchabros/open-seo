# Research: Growth Agent, Actions and Content Plan

Phase 0 decisions. Each entry lists the decision, why it was chosen, and the alternatives that lost. The technical context has no open NEEDS CLARIFICATION items. The unknowns found while mapping the codebase are resolved below, or listed in the closing section "To verify during implementation".

Three conventions apply to the whole document:

- **[verify]** marks something a builder must confirm in code or with a real response before relying on it. Every such item is collected at the end.
- **Spec changes.** Several decisions rely on changes to `spec.md` that the user approved on 2026-12-03. They are listed in "Spec changes and user decisions".
- **Provider facts are unconfirmed.** Anything said here about what an external provider returns (for example fan-out fields) comes from search results and reading existing code, not from a confirmed real response.

## Code facts that shape the design

All of these were read in the repository.

1. No user path dismisses or closes a content recommendation today. `dismissed` exists only in the enum, and `upsertRecommendations` reopens any `done` row that is still a candidate. FR-210 therefore needs a source-side change.
2. A closed content recommendation is not always a solved problem. A `write` row closes as soon as a content item exists, even at brief stage. It also closes when priority drops below 3 or the prompt is archived.
3. Schema recommendations block re-creation after dismissal. `dismissed` is terminal and goes into the `blocked` set in `schemaCheckJob.ts`. A check never moves `dismissed` to `resolved`. `markDeployed` works only from stage `deploy`.
4. `audit_issues` has no status. Audits finish in the separate lean audit worker (`src/audit-worker.ts`), so no action code may be imported there.
5. The 5-minute cron must not call providers. Every App gateway attribution requires a Workflow that carries the organization. `TrafficService.syncDueSitemaps` is the precedent: `startGrowthJob` with no customer.
6. The Every App transfer remaps only columns ending in `user_id`. Non-excluded tables move automatically.
7. `scripts/migrate-d1-to-postgres.ts` assumes there are no foreign-key cycles.
8. SAM runs tools with no approval step, and some of those tools start paid jobs. `useAgentChat` exposes `addToolApprovalResponse`, and Think 0.19 supports the AI SDK's `needsApproval`. The client has no approval UI yet. `SamChatAgent.importTranscript(messages)` adds messages without running a turn.
9. The `OPENROUTER_AUTH_FAILED` code and its client copy exist. Only the chat fails to surface them (T560).
10. `ContentService.createItem({origin:"title"})` makes a paid prompt-proposal call when a key exists.
11. `SearchOpportunityService` throws without GA4. `resolveDateRange` applies a 3-day Search Console lag.
12. `llmResponseResultSchema` already has `fan_out_queries`. `parseLlmResponseAnswer` and `parseDataforseoAnswer` drop it.
13. `AiVisibilityWorkflow` runs a quiet `content-recommendations` step after the first mention assessment. Late reads, settlement and a late assessment follow it, so it is not the last step.
14. Current versions: plugin 1.0.40, last SQLite migration 0095, last maintainer spec 0023.
15. `Markdown.tsx` renders only absolute http(s) links (`safeHttpUrl`).

## R1. Action identity and deduplication

- **Decision**: `growth_actions.dedupe_key` is unique per project and names *problem + target*, not the source. A source row maps to exactly one action (`UNIQUE(project_id, source_key)`). Keys are built only in `src/shared/action-keys.ts`:

| Finding | Type | Key |
|---|---|---|
| content rec `write`; AI gap; visibility drop without an own page | Content | `content:prompt:<promptId>` |
| content rec `publish` | Content | the action whose `content_item_id` is the item; else `content:prompt:<promptId>`; else `content:item:<itemId>`. A revision, or a second article when the prompt's action is already linked to another item, uses `content:item:<itemId>` in place of the prompt key, so it never reopens a finished article's action. |
| new-page topic | Content | `content:topic:<topicId>` |
| content rec `optimize`; positions 4–20; click, position or visibility drop on a page; optimize topic | Optimize | `optimize:page:<urlKey>`; without a URL, `optimize:item:<itemId>` |
| content rec `index` | Indexing | `indexing:page:<urlKey>`; without a URL, `indexing:item:<itemId>` |
| content rec `sponsor` | Other | `other:sponsor:<promptId>` |
| schema rec; readiness `breadcrumb`, `faq`, `organization` failure | Schema | `schema:<schemaType>:<urlKey, or site:domain>` |
| audit issue type | Technical | `technical:<issueType>:<host>` |
| bot errors 4xx / 5xx | Technical | `technical:broken-page:<host>` / `technical:server-error:<host>` (the audit's keys) |
| other failed readiness checks | Technical | `technical:readiness-<check>:<host>`, grouped with a page list |
| cited page | Outreach | `outreach:<urlKey>` |
| brand statement | Facts | `facts:<promptId>:<conflictsWith>` (stable across rewordings) |
| setup suggestion | Other | `setup:<integration>` |
| user or agent created | any | `user:<uuid>`; with a page or prompt target, the matching key above |

- `urlKey` is the host without `www`, then the path without a trailing slash, then the query without tracking parameters. Scheme and hash are dropped. Own URLs are first mapped through the latest audit's redirect and canonical data, up to 5 in-memory hops.
- If a user or agent creates an action whose key exists, the existing action is returned with `alreadyExists: true`.
- Audit issue types include the four crawl-stop types, so every finding appears.
- **Rationale**: the same problem on one target is one row for any source and any repeated import. Different problems on a page stay separate.
- **Alternatives**: one action per source row (duplicates); fuzzy or model matching (not repeatable); one action per page (hides problems).

## R2. Import timing

- **Decision**: `syncActions(projectId, actor)` runs:
  1. before every actions list, detail or analysis read (app and MCP), and before `ContentService.listRecommendations`, so the Content list never shows a row its action has closed
  2. right after a user changes a source (content rec status, schema dismiss or mark deployed), with that user as actor
  3. daily, from `dailyMaintenance`, for projects with at least one action whose status is not `proposed` or `no_longer_applies`, oldest `actions_synced_at` first, within a 60 s budget. Proposals are refreshed on read.

  It reads the sources, computes candidates and writes only differences. Workflows and the audit worker get no `syncActions` hook. The last step of `AiVisibilityWorkflow` (R12) only classifies pages.
- **Rationale**: correct on the next load, needs no backfill, keeps the audit worker lean. The daily pass keeps automatic completion dates within a day. It also notices a dismissed or completed problem that was resolved and later returns (FR-107). Known limit: an audit problem that is resolved and returns between two syncs is not seen as a return.
- **Alternatives**: hooks in five workflows (more wiring, existing projects still need a backfill); cron only (stale lists); database triggers (not portable).

## R3. Lifecycle and concurrent changes

Statuses: `proposed, open, in_progress, done, measured, dismissed, no_longer_applies`. The allowed transitions are defined in data-model.md "Action status"; this entry explains them.

These transitions follow FR-211 and FR-107 as changed on 2026-12-03.

| From | To | Who |
|---|---|---|
| proposed | open | user, agent, MCP |
| proposed | dismissed | user, agent, MCP, or a dismissal at the source |
| proposed | done | only when a person marked it done at the source |
| proposed | no_longer_applies | system |
| no_longer_applies | proposed | system, when the problem is back |
| open ↔ in_progress | | user; starting a next step moves open → in_progress |
| open, in_progress | done | user, or system when resolved |
| open, in_progress | dismissed | user, or a dismissal at the source |
| done | measured | system (stage 4) |
| done, measured, dismissed | open | user reopen |
| done, measured | open | system, when a *resolved* problem reappears |
| dismissed | proposed | system, under the R6 return rule |

- **Atomic change**: one `runBatch`:
  1. `UPDATE growth_actions SET status, last_event_id=:eventId … WHERE id, project_id, status=:from`
  2. insert the event with `INSERT … SELECT` from the action where `last_event_id=:eventId`
  3. write sources and baseline with the same `EXISTS` guard

  Afterwards, look for our event row. If it is missing, re-read the status and retry once from the new status if that transition is legal. Otherwise list the action in `skipped`; the call does not fail.
- `startActionContent` claims `content_item_id` only while it is null. The loser deletes its new item and returns the winner's. Article generation keeps its existing claim, so a paid step runs once.
- **Rationale**: a D1 batch cannot roll back on zero affected rows, so the guard on `last_event_id` is what makes a lost race detectable and keeps the event history truthful.
- **Alternatives**: last write wins without history; row locks (not on D1).

## R4. Status sync

For Content, "resolved" means published (FR-212). A1 and A3 add the missing dismiss and done write path to content recommendations (FR-210). Schema "done" records a deployment awaiting a separate re-check (FR-210).

**Action → source** (same batch):

| Source | dismissed | done | reopen |
|---|---|---|---|
| content rec | `dismissed`, `closed_by_user=true` | `done`, `closed_by_user=true` | `open`, `closed_by_user=false`, only a row a person closed; one that a refresh closed stays closed, so the next refresh cannot undo the reopen |
| schema rec | `dismissed` from an open stage | `recheck`, `deployed_at=now` from `generate` or `deploy`. **No check starts.** The UI shows "Deployed, awaiting re-check". | `deploy` if markup exists, else `generate`; clear `deployed_at` and `resolved_at`; only if no other open row has the same key |
| audit issue, cited page, brand statement, analysis signal | nothing to write | nothing to write | nothing to write |

**Source → action.** `importFindings` gives each source row a `state`:

- `open`: still reported.
- `closed`: closed by a person.
- `resolved`: the problem is gone.
- `withdrawn`: no longer reported, but not solved.
- `removed`: derived, its foreign key is null.

Content rules:

| Type | `resolved` when | `withdrawn` when |
|---|---|---|
| write, publish | the linked item is `published` or `tracked` | any other closure. If an item exists and is unpublished, a kept action moves to `in_progress` with `content_item_id` set. |
| index | item is `submitted` or `indexed` | otherwise |
| optimize | a published revision exists, or the page is cited | otherwise. An unpublished revision is claimed the same way. |
| sponsor | never | candidate gone |

Schema: `generate`/`deploy` = open; `recheck` = closed; `resolved` = resolved; `dismissed` = closed.

Effect on the action:

- **All sources resolved**: kept → `done` with `resolved_automatically`. Proposed → `no_longer_applies`. A removed source that was never resolved blocks this. An analysis signal is `resolved` only when a full read measured its target as healthy (striking distance, AI gap, readiness except crawl, readiness schema, drops, bot errors), in every status. For a kept Content action (`open`, `in_progress`) it is only `withdrawn`, because for content solved means published (FR-212). A drop that is merely missing may have slid out of its window, so it is only `withdrawn`; the proof for drops and bot errors is in R8 under "Solved drops and bot errors". A failed, skipped or cut-off read resolves nothing. A solved import finding decides over a signal of the same problem, which means on every type but `optimize`; a person's closure at the source decides over any signal.
- **All withdrawn or removed**: proposed → `no_longer_applies`. Kept stays, labelled "No longer reported" or "Removed".
- **A person closed it at the source**: the action follows, attributed to that person.
- **Still detected** is derived: status is done or measured, a source is open, `detected_at > done_at`, and `problem_resolved_at` is null. The status does not change.

Source-side changes:

- **`ContentRepository.upsertRecommendations`**:
  - A candidate row keeps its status if it is `dismissed` or `closed_by_user`; otherwise it becomes `open`.
  - A non-candidate row that is open, dismissed or closed by a user becomes `done` with `closed_by_user=false`. Brand-gap rows stay exempt from this staleness rule.
  - The statement that closes `write` rows once an item exists also clears `closed_by_user`.
  - Result: a problem that vanishes and returns reopens by itself.
- **`upsertGapRecommendation`** (`contentRecommendations.ts`) writes only when the existing row is not `dismissed` and not `closed_by_user` (`setWhere` on the conflict update). When nothing is returned, `addGapRecommendation` throws `CONFLICT`: "This recommendation was dismissed or completed. Reopen it in Actions."
- **`schemaCheckJob` "recommend" step**: a dismissed recommendation whose targets now pass moves to `resolved`. A later failure then creates a new row with the same action key.

Sync uses the same source writes:

- (a) When the system returns an action, the source is reopened in the same batch.
- (b) When a content recommendation is open while its action is `dismissed`, `done` or `measured`, and no return condition holds, sync closes it again: `dismissed` for a dismissed action, else `done`, with `closed_by_user` true: only a recommendation whose source was already closed or withdrawn; a new finding stays open. No event is written. (b) does not apply to schema recommendations or audit issues, which show "still detected".

Already-dismissed schema recommendations are imported once as `dismissed` actions, so another source cannot revive them. Resolved ones are not imported.

- **Rationale**: the existing source rows stay the source of truth, so nothing is copied and two views cannot disagree. A closure at the source is not the same as a solved problem, which is why `withdrawn` exists.
- **Alternatives**: one status table for all sources (replaces the sources of truth); one-way sync (breaks FR-204).

## R5. Audit issues as actions

- **Decision**: use the newest `completed` audit per start host (`status='completed'`, ordered by `completed_at`; not `getLatestAuditForProject`, which returns running audits). One action per issue type and host, with the page count from a grouped query like `getIssueTypePageCountsForAudit`. Page lists are read live from `audit_issues`. Up to 25 pages are also saved as targets for impact and for evidence that survives deletion.
- An issue missing from a newer audit counts as resolved only if that audit is complete, is for the same host, has no crawl-stop issue and has empty `excludePaths`. The audit must also have read the site: at least one readable page, no page that was blocked, rate limited, failed to fetch or answered 5xx, and no `javascript-rendering-suspected` issue. Otherwise nothing changes.
- For each audit source, ignore an audit whose `completed_at` is earlier than the source's `last_seen_at`. So deleting the newest audit revives nothing, and one host never hides another. An audit that proves nothing about a missing issue does not move `last_seen_at`. A detection counts only if the audit finished after `done_at` and after `problem_resolved_at`, when set.
- **Rationale**: `audit_issues` has no status and the audit worker must stay lean, so the action layer reads the audit data as it is and decides resolution conservatively.
- **Alternatives**: one action per page (FR-214); copying issue rows (stale duplicates).

## R6. Scoring, levels and the return rule

Two parts follow the 2026-12-03 spec changes: the key-page stand-in for "project goal" in the Business factor (FR-111), and the system return of a resolved problem on done or measured actions (FR-107).

**Factors**, each 0–1, or null when unknown:

| Factor | Definition |
|---|---|
| Demand D | prompt: priority/5 · page or query: `clamp(log10(1+impressions28d)/4)` · audit: `clamp(ln(1+pages)/ln(101))` · schema: priority/5 · cited page: `clamp(citing answers/20)` |
| Gap G | prompt: leader visibility − own visibility · page: `clamp(1 − ctr/0.10)` · audit severity: critical 1, warning 0.6, info 0.25 · indexing 1 · outreach 1 · facts 0.8 · drop: relative loss |
| Business B | best available: prompt priority/5; GA4 key-event rate ÷ (2 × site average), clamped; 0.8 if the page is a project key page (the structured stand-in for the project goal) |
| Confidence C | 1 − 0.2 per missing D, G or B; ×0.6 for a small sample (<10 answers or <100 impressions); minimum 0.2 |

- **Neutral value** for a missing D, G or B: **0.5**.
- **Value** `V = 0.40·D + 0.30·G + 0.30·B`
- **Opportunity value** `O = V × (0.6 + 0.4·C)`. **High ≥ 0.60, Medium ≥ 0.35, Low below.**
- **Score** `= round(100 × O × E)` with effort factor E: Small 1.00, Medium 0.85, Large 0.70.
- **Order**: score desc, O desc, effort asc, `dedupe_key` asc. This is the order of an analysis and of Tasks; Review follows FR-221: themes ordered by their best action, then theme name. Within a theme: opportunity (High first), score descending, effort ascending, `dedupe_key`. Tasks: score descending, opportunity, effort ascending, `dedupe_key`. A null score sorts last.
- Values are absolute, not percentiles, so other rows cannot change an action's level. Windows use whole UTC days.

**Effort**:

- Small: Indexing, Schema, publish, title/meta/heading/alt/canonical issues.
- Medium: Optimize, Outreach, Facts, other Technical.
- Large: Content (write), `server-error`, `duplicate-content`, `javascript-rendering-suspected`, `thin-content`.
- Other: Small.

**Return rule**: on dismissal, store `dismissed_opportunity`. Sync or analysis returns the action to `proposed` only when one of these holds:

- the system level is at least one step higher than `dismissed_opportunity` → `opportunity_rose`
- `reappeared` always needs `problem_resolved_at` to be set, and then the problem is detected again or its source is open again. Without it, only `opportunity_rose` returns a dismissed action.

A `done` or `measured` action returns to `open` (not `proposed`) only under `reappeared`. Its earlier results (baselines, measurements, events) are kept. "Still detected" without a prior resolution never reopens an action.

- **`problem_resolved_at`**: Set to the sync or re-check time, in the same batch, when the action has at least one source and all of them are `resolved`, or when a technical re-check no longer finds the problem. A removed source that was never resolved blocks it, because a deleted finding proves nothing; only a source resolved before its deletion counts. `closed` and `withdrawn` never set it. Cleared when the action returns or is reopened, by the system or a user.

The reason is stored and shown. The rule sits on the action, so it covers every source. A reopened action with new user-edited levels still compares system levels.

**Theme**: the prompt's topic for prompt-linked actions, else a fixed label ("Technical health", "Structured data", "Indexing", "Page improvements", "Outreach", "Brand facts", "Other"). Users can edit it.

**User edits**: `text_edited_at` freezes title, theme, reason and steps against import. `rating_edited_at` freezes opportunity and effort. System score, factors, evidence and targets keep refreshing, but a refresh never removes a target with `added_by_user`.

- **Rationale**: rules make the ranking repeatable and explainable, and absolute thresholds keep a level stable when unrelated rows change.
- **Alternatives**: percentile scoring as in SearchOpportunityService (levels move with unrelated rows); model ranking (forbidden).

## R7. Next steps and re-checks

| Type | Step |
|---|---|
| Content | `startActionContent` creates or opens the content item with the brief and opens the wizard. It skips the paid prompt proposal. |
| Optimize | the same, with origin `optimize` and the page URL or `revisesItemId` |
| Technical | affected URLs, `howToFix`, re-check |
| Schema | `/schema?recommendation=<id>`; without a recommendation, `generateForType(type, url)` |
| Indexing | a dialog lists the URLs. Content items go through `ContentService.requestIndexing`, other URLs through `IndexNowService.submitUrls`. |
| Facts | brand statement: statement, answer, conflicting section, sources (B1). Otherwise: title and reason, the latest answer of the linked prompt that names the brand, labelled as the closest stored answer, and its sources (A4) |
| Outreach | R12 |
| Other | steps and status only |

- **Technical re-check**: job kind `actionRecheck`. Only issue types that `runPageReporters` can decide from one page (not `deep-page`, multipage or link-graph types), and at most 50 affected pages. It fetches with `fetchReadinessPage`, builds the page record with the extracted `buildCrawledPage` helper and runs `runPageReporters`.
  - No page reports it → `done` (`recheck_passed`).
  - Some do → unchanged, "still detected on N pages".
  - Any page unreadable → unchanged, the reason is shown.
- **Readiness signals**: an action with only `signal:readiness:<check>:<host>` sources is re-checked free over the failing pages of the latest readiness results, plus action pages the last check could not judge. 1 to 50 pages, no rendering, with `checkReadinessHtml`. A shell page, a redirect, a page that does not apply any more or a page cut off at the size limit is unreadable and fails the re-check with the reason. The cut-off rule also covers site-audit re-checks, except `broken-page` and server errors.
- No re-check (accepted by the user on 2026-12-03 as exceptions to FR-216, T460): `crawl`, bot errors, more than 50 pages, several schema pages, actions a person created. A cut-off readiness list has none either, because its pages are unknown. Other issue types, or more than 50 pages: the step offers a new site audit, whose completion sync decides.
- **Schema re-check**: confirm first, because a JavaScript page may use rendering credits on hosted, then `SchemaMarkupService.startCheck(page)`. `resolved` completes the action. Without a recommendation, a signal-only action uses the page and schema type of its target and the same page check. A failed check leaves the action as it was. A page that redirects to another page (`actionUrlKey` differs) counts as not read.
- **Takeover**: on read, `growthJobStopped(env, recheck_id, recheck_started_at)` clears a dead re-check with outcome `failed`.
- **Rationale**: re-checking with the same page reporters the audit uses gives the same answer as an audit, without a full crawl. The schema re-check can cost rendering credits, which is why it asks first.
- **Alternatives**: a full audit per re-check (slow); trusting the user (FR-216).

## R8. Growth analysis job, cost, cap, resume

Two parts follow the 2026-12-03 spec changes. SC-009 and FR-102 use a measured upper bound per model call, with the job stopping after any overrun. "Wrong brand facts" are used only from stored brand-analysis results, and a missing brand analysis is listed as missing data (FR-110).

- **Decision**: job kind `growthAnalysis`. Steps:
  1. `start` (free)
  2. `sync` (free)
  3. `collect-<source>`, one per source, each failure-tolerant, writing `growth_analysis_inputs`. The 12 sources are `ai_visibility`, `search_console`, `analytics`, `rank_tracking`, `audit`, `readiness`, `schema`, `indexing`, `cited_pages`, `brand_analysis`, `bot_traffic` and `content_topics`
  4. `propose` (free): score, return rule, evidence gate, write at most 10 new or returned actions and the ranked links
  5. `text-<i>` (paid, SINGLE_ATTEMPT), 5 proposals per call, saved in the same step
  6. `summary` (paid, SINGLE_ATTEMPT)
  7. `complete`
- **The analysis buys no DataForSEO data.**
- **Sources and windows**: AI visibility, brand analysis and bot traffic 28 days; Search Console 28 days ending 3 days ago, compared with the previous 28; GA4 the same window; newest completed audit, readiness audit and schema check; rank snapshots, latest vs at least 7 days earlier; topics from C2.
- **Candidates (FR-110)**: the rows of R1. Thresholds:
  - competitor gap: a tracked competitor named in ≥2 answers and own brand in 0
  - pages at average position 4–20 with ≥50 impressions
  - cited pages that pass R12
  - drops: position ≥5 places; clicks ≥30% and ≥10 clicks; visibility ≥20 points (reuse `loadAiVisibilityMovers` and `buildClickChanges`)
  - bot errors with ≥3 hits
- **Solved drops and bot errors** (decided by the user on 2026-12-03, T450): today's value is compared with the window before the drop was reported.
  - The reference is an evidence row of the signal (`<sourceKey>:reference`, for rank one `:reference:<keywordId>` per dropped keyword, at most 25). No new column. It only changes to a better earlier value, or to the new drop's value once the signal was resolved. A drop stored without a reference never gets one and is only withdrawn.
  - Tolerance, half of each drop threshold: clicks ≥85% of the reference, Search Console position within 2.5, rank within 2 places, visibility and citation rate within 10 points. Half, because at the full threshold an action would flap.
  - Proof: Search Console needs a full current read and ≥100 impressions (for position also in the reference). AI needs ≥10 answers on each side, no failed answer, and every prompt, engine, market and brand cell of the reference window answered today. Rank needs every reference keyword found in the newest run.
  - Bot errors: full read, every stored page with ≥3 counted hits and no 4xx or 5xx in 28 days, fewer than 25 stored pages. 3xx counts as working.
  - A failed or partial read, a small sample or a missing value resolves nothing.
- Without GA4, the GSC part uses `GscService.getPerformance` directly, because `SearchOpportunityService` throws.
- **Evidence gate**: a candidate with no evidence row is dropped.
- **Top steps**: the 3 best actions over the new ones and existing `proposed`, `open` and `in_progress` ones.
- **Empty project**: setup candidates (connect Search Console or Analytics, run an audit, track prompts), with a link to the setup page as the named source.
- **Estimate**: the number of proposals is unknown before the run, so the maximum is used. Without a key: `0`. With a key: `(ceil(10 / 5) + 1) × ANALYSIS_CALL_MAX_USD`. That constant is null until the user has measured it after B1 (T170). While it is null, the estimate is 0 and no model call starts. All USD values are raw provider cost. On hosted, `costCredits = creditsForProviderUsd(costUsd)` and the UI shows credits; self-host shows USD.
- **Cap**: `DEFAULT_ANALYSIS_CAP_USD = null` means no default cap exists yet (D2; open decision D-5). The cap of a manual run is then the server's current estimate, which the user confirmed. While it is null, a schedule cannot be turned on. Once it is set, a manual cap is `min(estimate, DEFAULT_ANALYSIS_CAP_USD)` and a scheduled cap is `min(analysis_cap_usd, DEFAULT_ANALYSIS_CAP_USD)`. `maxCostUsd` is only the refusal threshold; a larger value never raises the cap. Before each model call, `actual + call max ≤ cap` must hold. Otherwise the run finishes as `partial` with `partial_reason` `cap_reached` and rule text.
- **Start**: the client sends `maxCostUsd` from the estimate. The server recomputes and refuses if the current estimate is higher.
- **One active run**: partial unique index on `status IN ('queued','running')`. A second start gets `CONFLICT` with the running id.
- **Interrupted**: a failed job or stale takeover sets `interrupted` with the error code, and a new run can start. **Resume** creates a new workflow instance for the same row, repeats the free steps and skips proposals whose `text_source` is already `model`, plus a saved model summary. Resume uses the same estimate and needs a new confirmation: `cap_usd` becomes `actual_cost_usd + confirmed estimate`, limited by the default cap once one exists. Running out of credits ends in `interrupted` with `INSUFFICIENT_CREDITS` and results kept, so it can be resumed. An analysis never writes `credits` as `partial_reason`; that value is shared with `content_topic_builds` (enum `cap_reached`, `credits`, `source_failed`, `model_failed`), where a build that runs out of credits ends as `partial` with `credits` because it is not resumed.
- **Billing**: `withResearchAdmission` + `billOpenRouterStep(customer, "growth_analysis", …)`. The same usage is added to `actual_cost_usd`. No monthly allowance.
- **Rationale**: the analysis reads stored data and free sources, so the only possible spend is optional model text, and that spend is bounded before each call.
- **Alternatives**: buying keyword data during analysis (belongs to US6 and breaks the cap logic); a JSON snapshot of candidates (unneeded, inputs are free and deterministic).

## R9. Model use and untrusted text

- **Decision**: models return only `Output.object` text fields keyed by ids we sent. Unknown ids are dropped. No tools are passed. Prompts state that all content is data. Output fills only title and reason (if `text_edited_at` is null), summary and drafts. Numbers shown in the UI come from evidence rows, never from model text. Rule text is English; drafts and briefs use the project language.
- **Rationale**: pages, answers and statements are untrusted text. A model that cannot call tools and can only fill whitelisted text fields cannot be steered into an action.
- **Alternatives**: an agent with tools for the analysis (injection risk, not repeatable).

## R10. Evidence that survives deletion

- **Decision**: `growth_action_evidence` stores a short text snapshot: label, value, period or date, sample, engines, measured or estimated. Foreign keys to the source row and answer use SET NULL. "Removed" is derived: `kind='answer'` with no `observation_id`, or `kind='finding'` whose source row lost its reference. Targets keep a label snapshot too.
- **Rationale**: FR-207 without copying whole records.
- **Alternatives**: cascade (loses history); ids without foreign keys (not normalized); JSON snapshots.

## R11. Assignees

- **Decision**: `listAssignableMembers(scope)` per mode: hosted and password → `member` ⋈ `user`; Every App → SDK `listMembers`; Cloudflare Access and local → rows of `user` without a `member` row (accounts from an earlier hosted or password setup are left out; see T023). The assignee is stored without a foreign key, because an Every App member may have no `user` row yet. It is validated on write. On a successful list, people who left are cleared.
- **Rationale**: one function hides the per-mode difference, and validation on write keeps assignees inside the project's own people.
- **Alternatives**: `getTeam` (refuses on Every App and exposes invitations); a foreign key to `member` (missing in two modes).

## R12. Cited listicles and directories

"Other" and "unknown" share one label while two values are stored (FR-217).

- **Classification** (`classifyCitedPage`, pure). First match wins:
  1. own or competitor domain, or a known social, video, encyclopedia or forum host → `other`
  2. host in `directory-hosts.ts` (about 40 hosts, including Polish ones) → `directory`
  3. title matches a "top N / best / ranking" pattern (en, pl, de, es, fr, it) → `listicle`
  4. only the URL path matches, or the path looks like `/directory/`, `/category/`, `/companies/` → `unknown` until the page check confirms at least 5 repeated item headings or 5 distinct external link domains
  5. otherwise `unknown`

  The UI shows `other` and `unknown` as one label. A user's class is never overwritten.
- **Scope**: URLs cited in at least 2 answers in the last 90 days, top 200.
- **Page check**: job kind `citedPageCheck` (free, no customer). At most 25 pages per run, unchecked first, then those older than 30 days. `fetchReadinessPage` → `htmlToMarkdown` → `markdownToText` → `matchAiBrand` for the own brand and each competitor. A link to the brand's domain also counts as named. A failed fetch, a JavaScript shell, or a body that reached `MAX_HTML_BYTES` without the brand → `unreadable`, never "missing". Pages are never rendered (that could cost credits).
- **Start**: a quiet last step of `AiVisibilityWorkflow`, after the late reads, settlement and late assessment, classifies and starts the job if pages are due. There is also a button. `findLiveRecentGrowthJob` prevents parallel jobs.
- **Stale takeover: not needed.** The job moves no status row through queued or running. `cited_pages.check_status = unchecked` means "work is due" and blocks nothing. A dead instance leaves its pages due, and the next start picks them up; `findLiveRecentGrowthJob` clears the dead registry row. Because this kind carries no customer, A2 widens that function's parameter from `GrowthJobParams["kind"]` to `GrowthJobPayload["kind"]`.
- **Proposal**: class listicle or directory, `checked`, at least one competitor, brand absent. If a later check finds the brand, the source is `resolved`.
- **Draft**: template with fill-in fields when there is no key. With a key, `generateOutreachDraft` is paid, shows its estimate and stores an editable text. Nothing is sent. **Accepted behaviour** (T449, an exception in spec.md since 2026-12-03, T460): the template exists in Polish and English only. Projects in any other language get the English one, and a model draft follows the project language.
- **Rationale**: classification and the brand check are deterministic and free, and an unreadable page never produces a false "brand missing".
- **Alternatives**: model classification (forbidden); a SERP or backlink provider (paid, unneeded).

## R13. Baselines and checkpoints

The Search Console lag handling (provisional values for 3 days, then final) follows FR-220.

- **Decision**: each completion creates a `growth_action_baselines` row and, for 2, 4 and 8 weeks, one measurement per target and metric. Both sides are N×7 UTC days: *before* = the N weeks ending on the completion day, *after* = the N weeks starting the next day.

| Target | Metrics | Source | Minimum on each side |
|---|---|---|---|
| prompt | visibility %, citation rate % | stored answers, only engines present on both sides | 3 answers |
| page | clicks, impressions, average position | Search Console (free) | 50 impressions on at least one side; position needs impressions on both |
| keyword | average best position | rank snapshots of the project's own domain | 1 check on each side |

- **Capture**: prompt and keyword before-values are written with the completion, right after the batch. The job `impactCapture` (free, no customer; its after-values, `measured` and the checkpoint steps arrive in D1) fetches Search Console values at once as provisional, and the daily tick repeats it once the completion day is at least 3 days old (`search_finalized_at`). The daily tick also starts it for due checkpoints. Capture errors never block completion. Baselines without rows are repaired by the next tick.
- **Start and takeover**: the `subjectId` is always a fresh UUID, for both starts (completion and daily tick), because workflow instance ids must be unique. Before either start, `findLiveRecentGrowthJob(env, projectId, 'impactCapture', 10 * 60_000)` must return null; otherwise the start is skipped and the next daily run captures what is missing. The job is free and idempotent: it upserts on `(baseline_id, weeks, metric, target_key)`. No stale takeover is needed: `growth_action_measurements.status = pending` means "work is due" and blocks nothing, so a dead instance leaves its measurements due.
- **Due**: window end + 1 day for prompts and keywords, + 4 days for Search Console.
- **Result**: `compared` or `not_enough_data` with a reason (`too_few_answers`, `no_impressions`, `no_rank_data`, `not_connected`, `target_removed`, `reopened`, `branded_prompt`; `no_target` is derived for a completion with no target and never stored). The first `compared` row moves `done` → `measured`. A prompt is compared on the engines present on both sides, and its before-value is replaced by the same-engine one. A missing Search Console connection closes a due page row at once; other Search Console failures are retried daily for 7 days after the due day, then close it as `not_connected`. A due row of a reopened action closes as `reopened`. On a second completion, the old baseline gets `superseded_at`, its pending rows become `not_enough_data/reopened`, and a new baseline starts.
- **No paid collection is ever started.**
- **Wording**: "change after the action". Colours and arrows never say "caused".
- **Rationale**: before-values are captured at completion, so later retention or disconnection cannot remove them. Equal N-week windows on both sides keep the comparison fair.
- **Alternatives**: one fixed 14-day window (a monthly tracker would rarely have data, which breaks SC-006); computing before-values later (retention or disconnection could lose them).

## R14. Keyword data, freshness and cost

- **Decision**: volume, difficulty and intent live only in the existing `keyword_metrics` table. Search Console values live on topic keywords. Both are shown with their own date and are never added together. Current = `fetched_at` within 30 days.
- A keyword the provider omits gets a null row, so it is not bought again. Compare dates as parsed times, because SQLite defaults use a different format.
- Competitor fetches are logged in `content_keyword_fetches`, so an empty result also counts as fetched.
- Limits: 1,000 Search Console queries (90 days), 5 competitors × 200 keywords, 2,000 keywords per project, plus saved and fan-out keywords.
- Estimate uses `dataforseoPricing`: Labs `0.012 + n × 0.00012` per call, Ads `0.09` per call. At the limits that is about $0.28 for metrics and $0.18 for competitors raw, plus model calls.
- Cap = the server's current estimate at start, which the user confirmed. `maxCostUsd` is only the refusal threshold and never raises the cap. Check before each purchase. Save after each batch, so a new build never rebuys.
- `fetchKeywordMetricsForList` and `rankedKeywords` run through `createDataforseoClient`, with credit feature `content_topics`.
- The market is the project's `location_code` and `language_code`, shown on the page.
- **Rationale**: one metrics cache means one place where freshness and cost are decided, and null rows stop repeat purchases.
- **Alternatives**: a second metrics cache; SERP-overlap clustering (one paid SERP per keyword).

## R15. Topic grouping

- **Job** `topicBuild`, with a one-active index and a stale takeover through `growthJobStopped(env, instance_id, created_at)`, like R8. Steps:

| # | Step | Policy |
|---|---|---|
| 1 | `start` | FREE_STEP |
| 2 | `collect-search` (Search Console queries and pages) | FREE_STEP |
| 3 | `collect-stored` (saved and research keywords; fan-out keywords from F2) | FREE_STEP |
| 4 | `competitor-<i>`, one per competitor | SINGLE_ATTEMPT, paid |
| 5 | `metrics-<i>`, at most 700 keywords | SINGLE_ATTEMPT, paid |
| 6 | `set-aside` (rules) | FREE_STEP |
| 7 | `group-<i>`, at most 150 keywords, only with a key | SINGLE_ATTEMPT, paid |
| 8 | `group-rules` (everything not validly grouped) | FREE_STEP |
| 9 | `match-score-save` | FREE_STEP |
| 10 | `complete` | FREE_STEP |

- **Paid steps**: each checks the cap, buys, and saves its result and cost in the same step. It is never retried. It catches its own failure and returns an outcome, so the build continues: a failed competitor is skipped, failed metrics stay "no data", failed grouping falls back to rules. After `cap_reached` or `credits`, no further paid step runs. The build then ends as `partial`.
- **States**: `queued → running → completed | partial | interrupted`. All three end states are final. A build is not resumed; a new build is the resume, because saved metrics and logged competitor fetches are still current and are not bought again. `partial`: finished with the cap reached, credits exhausted, or a source or model failure. `interrupted`: the job could not start, failed unexpectedly, or was taken over; `error` holds the code. `partial_reason` uses the same enum as `growth_analyses` (`cap_reached`, `credits`, `source_failed`, `model_failed`).
- **Takeover** runs on `getContentTopics`, `get_content_topics`, `estimateTopicBuild` and before a start. Model grouping may run again in a new build; data is never rebought.
- **Normalize**: `normalizeKeyword`, unique per project.
- **Set aside** (recoverable, with reason): `competitor_brand`, `own_brand`, `off_offer` (competitor-only keywords sharing no token with the offer vocabulary: context sections, research keywords, prompts, saved keywords, own queries), `user`.
- **Without a key** (labelled "Simple grouping"): tokens without stopwords, cut to 5-character stems. Keywords join the first topic with the same intent class and either the same own best page or a token Jaccard ≥ 0.6. Keywords are processed by volume desc, impressions desc, text asc.
- **With a key**: batches of 150 keywords plus existing topic names. The output maps keyword ids to topics. Missing or invalid ids fall back to the rule. Off-offer can also be decided here. The model never supplies numbers.
- **User decisions win**: keywords with `placement='user'`, and topics that are pinned, rejected, accepted, merged or edited, are not changed. Refresh adds new keywords and regroups the rule-placed ones in undecided topics. Keywords a model placed keep their topic. (T449)
- **Recommendation**:
  - `skip`: best own page at position ≤ 3, with no cannibalization
  - `optimize`: an own page with impressions
  - `new_page`: no own page
- **Cannibalization**: two or more own pages with impressions for one query in the chosen period (28, 90 or 180 days; default 90). Changing the period repeats only the free Search Console step.
- **Score** `= round(100 × S × (0.6 + 0.4·C))` with `S = 0.35·demand + 0.15·(1 − difficulty/100) + 0.20·competitor gap + 0.15·offer fit + 0.15·AI visibility`. Demand is the larger of normalized volume and normalized impressions, not their sum. Neutral 0.5 and confidence as in R6.
- **Rationale**: the rule mode works with no key and is repeatable. The model mode only improves the grouping and never supplies a number.
- **Alternatives**: embeddings (new dependency and cost).
- **Accepted behaviour** (T449): a build never regroups keywords that a model placed. Asking again would pay a second time for the same keywords and could move them between topics with no new data. A person can still move, split or merge them.
- Two grouping modes can give different topics. The mode is stored and labelled, and user decisions survive both.

## R16. Plan and calendar

- **Decision**: `growth_settings.monthly_capacity` (1–60, shown default 4). Accepting a topic creates the plan item and exactly one action (R1 keys; an existing action is linked). `fillCalendar` is pure:
  - Items with `placed_by='user'`, or with a started article, stay.
  - The rest are ordered by score desc, then topic name, and put in the first month from the current one with a free slot.
  - Within a month, dates are spread evenly over the days left.
- It runs on accept, un-accept (`removePlanItem`), capacity change and refresh. Plan status is derived from the action and content item: planned, writing, ready, published, dropped. Nothing is stored twice.
- **Un-accept**: `removePlanItem` (input `planItemId`, output `{ topicId, actionId: string | null }`) deletes the plan item, sets the topic back to `active` and refills the calendar. The action is unchanged and the topic keeps `action_id`, so accepting again links the same action. The user can dismiss the action separately. A started article is not touched. Accepting creates the action as `open`; if the linked action is still `proposed`, it moves to `open`. Over MCP, `update_content_topic` gets the operation `unaccept { topicId }` in C3, calling the same service.
- **Merge**: the source topic becomes `merged` and keeps its action. `merged_into_topic_id` is a plain id with no foreign key: the Every App move inserts one row per statement in rowid order with no deferred checks, and the Postgres copy reads in primary-key order, so a topic merged into a later topic would fail its foreign key. Topics are never deleted one by one, only with their project, so it cannot dangle. If both topics have an action or article, the caller must name `keepActionId`, else `CONFLICT`. **Split**: the existing links stay with the original topic unless the user moves them.
- **Brief**: `buildTopicBrief` writes keywords with data, intent, related prompts, fan-out queries, question keywords and knowledge excerpts, and names every empty part. It is saved as a `brief` version when writing starts. Built in C1, saved in C3. **Accepted behaviour** (T449, an exception in spec.md since 2026-12-03, T460): the brief's headings and rule-based notes are in English, like the rest of the interface. Its keywords, prompts and knowledge excerpts stay in the market language.
- **Rationale**: a pure fill function is easy to test, and deriving the plan status keeps one truth.
- **Alternatives**: storing the status on the plan item (drifts).

## R17. Fan-out storage

All provider facts in this entry are **unconfirmed**: they come from search results and from reading the existing parsers, not from a confirmed real response. They must be confirmed with a real response before F2 is announced (Assumptions in `spec.md`). Adding a fan-out query "to the plan" creates a topic or joins a matching one, and the calendar follows on accept (FR-404).

- **Decision**: child table `ai_fan_out_queries` of `ai_observations`. "Collected" means at least one row. A missing or empty field is "not collected". Prompt, engine and date come from joins. At most 20 queries per answer, 500 characters each, NUL removed, unique per answer. Coverage X of Y = answers with rows ÷ answered answers.
- Parsing: `parseLlmResponseAnswer` (Claude and Perplexity) and `parseDataforseoAnswer` (ChatGPT, Gemini) read `fan_out_queries`. **Request settings stay unchanged.** `AI_FAN_OUT_ENGINES` lists engines known to provide them. The other engines (Google AI Overview and AI Mode at start) show "This engine does not provide queries".
- **To confirm with one real response** **[verify]**: that the scraper result has `fan_out_queries`, whether it ever appears without `force_web_search`, and whether Gemini's scraper has it. The LLM Responses field is already parsed by Prompt Explorer.
- **Adding to the plan**: the query becomes a `content_topic_keywords` row with source `fan_out`, joined to a matching topic or opening a new one. It is unique per project, so a second add returns `alreadyAdded`.
- **Rationale**: a child table is searchable and joinable, and the tolerant parser means a missing field costs nothing. History starts when F1 ships, so F1 should go early.
- **Alternatives**: JSON on the observation (not searchable); reusing Prompt Explorer answers (not tracked answers).

## R18. Comparability test (FR-405), gated

- **Status**: approved as a spend, then dropped by the user on 2026-12-03 (T210), before any call. The method below is kept. Fan-out queries are stored under the current request settings (F1), and collection settings stay unchanged. The question may be revisited after real answers show how many queries are returned; any future run needs a new approval.
- **Method**, in `docs/maintainers/fan-out-comparability.md` (shipped by F0): 30 tracked prompts, ChatGPT, same market. Arm A is the current request, arm B adds `force_web_search`. 5 repeats each, interleaved within 24 hours. Compare mention rate and citation rate per prompt.
- **Pass**: for both rates, the mean B−A difference lies inside the 95% range of A-vs-A differences (bootstrap over prompts), and the 95% interval of B−A lies within ±5 points.
- Not proven → the setting stays off. If the hard limit stops the run early, the result is also "not proven".
- **Preconditions.** The run needs neither F1 nor F2, because a script reads the raw responses. It must not go through the app: the app has no such setting, and the answers would enter the tracked data. Running early also answers the open question about the response field. It needs:
  1. The method document `docs/maintainers/fan-out-comparability.md`, written before any call so the pass rule cannot change afterwards.
  2. The script `scripts/fan-out-comparability.ts`, modelled on `scripts/brand-lookup-cost-profile.ts` (`--confirmLive=true`, refusal in CI). Arm A is the output of `aiTrackingTaskBody`, which F0 exports, with no change in behavior. Arm B adds `force_web_search: true`. Scoring uses `parseDataforseoAnswer` and `matchAiBrand`. It writes a local JSONL file and nothing to the database, and it can continue from the file without paying again. It never retries a call, because a lost reply may have been charged. A dry run prints the plan and cost without a call. **[verify]** that the script runner can resolve the provider access module, as it does for the existing cost scripts.
  3. From the user: the date, the project (brand, competitors, market) and 30 unbranded tracked prompts. **[verify]** that the account key covers the endpoint; a fallback provider token may not serve it.
  4. A **paired probe** first: one A call and one B call with the same prompt. It confirms that the parameter is accepted, whether `fan_out_queries` is present, and the billed price of each. Stop and ask if B is rejected or either call costs more than $0.004.
- There is no prior baseline measurement. The 5 repeats of arm A give the normal run-to-run variation. Runs already stored can be used to choose prompts where the brand is sometimes mentioned; prompts that are always 0% or 100% carry no signal.

| Item | Calls | Raw USD |
|---|---|---|
| Probe | 2 | 0.008 |
| Main run: 30 prompts × 5 repeats × 2 arms | 300 | 1.200 |
| **Total planned** | **302** | **1.208** |
| **Hard limit** | | **1.25** |

- 302 live ChatGPT answers (a paired probe, then 300) cost about $1.21 raw at $0.004 each, the repo's live price (`AI_LIVE_RECORD_COST_USD` in `src/shared/ai-visibility.ts`). Whether forced web search costs more is **unconfirmed**; the probe checks it. The user approved the spend on 2026-12-03 (D-4), then dropped the run the same day (T210). **The run will not happen** without a new approval. It would need the method document, the script, a date, a project with 30 prompts, and the hard limit of $1.25 raw. It needs neither F1 nor F2. A higher spend, a price above $0.004 or a second run needs a new approval. The result covers ChatGPT only; settings of other engines stay as they are.
- **Hard limit.** It uses the *billed* cost of each response. Before each call, the script checks `spent + cost of all calls in flight + highest price seen ≤ 1.25`. Run calls one at a time, or count every call in flight. A call with no known cost counts as charged.
- **Key.** With a direct provider key there is no markup. Through hosted billing the same calls would cost about 1.28 times as much, so use the direct key.
- **F0.** The method document and the script ship in their own small PR (F0), with no run and no results. There are no results, because the run was dropped (T210).
- **Cheaper option.** The standard queue costs $0.0012 per answer, so 300 answers cost $0.36. It is also what scheduled tracking uses. It needs task polling in the script. The approval was given for the live variant, so the live variant stays unless the user prefers otherwise.
- Even if it passes, turning the setting on is a separate change with a marked date in the trend.
- **Rationale**: FR-405 requires evidence that a changed collection setting does not shift the rates. Without it, only queries returned under the current settings are stored.
- **Alternatives**: turning the setting on and watching the trend (breaks comparability); skipping the test (violates FR-405).

## R19. AI Agent

D-1 and D-3 were approved on 2026-12-03. The chat agent file to change is `src/server/features/sam/SamChatAgent.ts`.

- **T560 (B0)**: `onChatError` returns an `Error` whose message is the `asAppError` code. `SamConversation` reads the hook's `error` and maps it with `getStandardErrorMessage`. **[verify]** how Think stores the terminal body, and that the raw provider text never reaches the client.
- **Navigation**: "AI Agent" in the Overview group → `/p/$projectId/sam` (URL kept). Replace visible "SAM" and "Sam" copy with "AI Agent" and remove `SamBetaGate`. Keep the key gate. Opened from the navigation, it offers the newest finished analysis only while no chat is newer, accepted by the user on 2026-12-03 as an exception to FR-115 (T460). The chat list must offer a way back to the main navigation.
- **Opening from an analysis**: `startAnalysisConversation` creates the session and title, then calls `importTranscript` with one rule-built assistant message: summary, table, absolute links. No model call, no new column. **[verify]** that the configured model accepts a history starting with an assistant message. If not, also import a short user message, "Show me the results of this analysis".
- **Suggestions**: `getAgentSuggestions` returns up to 4 rule-built questions from current data, with the static list as fallback.
- **Confirmation**: `create_action`, `update_action`, `run_action_step` and `run_growth_analysis` are added to the chat with `needsApproval: true`. `ChatMessage` shows an approval card that names the effect or cost. **[verify]** in a spike that a reload during approval and the `continueLastTurn` override behave. Fallback if the spike fails: no write tool and no paid-job tool in the chat. The chat links to the app, which asks for confirmation. For a new action, `propose_action` writes nothing and returns a link to the prefilled form, and saving it is the confirmation (FR-116). The user is told before B3 merges.
- **Existing paid chat tools**: `run_site_audit`, `run_ai_visibility_check`, `run_rank_tracker`, `run_brand_analysis`, `set_ai_visibility_schedule`, `research_ai_visibility_prompts` and `mark_schema_deployed` also require approval. Small metered lookups stay as they are: a paid tool that only returns information and leaves no job, schedule or other change (FR-205). T087 lists them and a test checks the list. `save_ai_visibility_tracker` starts a paid rating job, so it needs approval. B3 checks `complete_ai_research_setup`, `run_ai_readiness_audit`, `check_schema_markup`, `load_source_domain_metrics`, `create_rank_tracker` and `add_rank_tracking_keywords`. Any that starts or schedules paid work gets the same approval.
- **Prompt**: reply in the language of the user's latest message. State sample size, engines and period for tracked-answer claims. Never generalize to all AI models.
- **Rationale**: SAM runs tools with no approval step today, and B3 puts the chat in the main navigation, so paid or externally visible tools need a user confirmation that the server can enforce.
- **Alternatives**: a separate agent or chat table (duplicate); the model deciding that the user confirmed (not enforceable).

## R20. Schedule

The default cap that the schedule needs is open decision D-5 (not decided).

- **Decision**: fields on `growth_settings` (`off|weekly|monthly`, `analysis_cap_usd`, `analysis_next_run_at`). `runScheduledGrowthAnalyses(env)` joins the 5-minute cron in `src/server.ts` and follows `scheduledAiVisibility.ts`: bounded due query, conditional claim that advances `analysis_next_run_at` with `computeNextCheckAt`, then start. A skip inserts a `growth_analyses` row with status `skipped` and reason `already_running`, `over_cap`, `insufficient_credits` or `start_failed`. The customer is the `system` user, as in AI visibility.
- The credit check runs in the job's `start` step, because the cron must not call Autumn on Every App. On hosted the cron may check, as AI visibility does.
- **Indicator**: a dot on Actions while a scheduled run or skip has `viewed_at` null. Opening it sets `viewed_at` for the project. No email.
- **Gate**: the schedule ships only after `DEFAULT_ANALYSIS_CAP_USD` is set from measured costs.
- **Rationale**: reusing the existing scheduling pattern keeps the cron free of provider calls, and a visible skip reason means a scheduled run never fails silently.
- **Alternatives**: a new scheduler or queue (the repository has none); email notification (out of scope).

## R21. MCP

D-2 was approved on 2026-12-03: the existing tools stay without a confirmation input.

- **Decision**: tools use the same services, `withMcpProjectAuth`, loose output objects and `registerOpenSeoTools`. Free status changes need no flag. Externally visible or possibly paid steps use preview-then-confirm: without `confirm: true` the tool returns the effect and does nothing. Paid runs use the existing `maxCostUsd` pattern. The actor is `mcp` with the display-only `clientLabel`. `bulk` keep is not a confirmation.
- **Existing tools**: `submit_indexnow_urls`, `request_content_indexing`, `generate_article` and `optimize_content` have no confirmation input and are left as they are, so agents in use do not break. Confirmation applies to the new `run_action_step` and the paid new tools.
- **Rationale**: the new tools get a safe default without changing the contract of tools people already use.
- **Alternatives**: MCP elicitation (not widely supported).

## R22. Plugin version

One patch bump of all three `plugin.json` files per PR that adds tools, relative to `origin/main`, starting from 1.0.40. Later PRs take the next free patch. No shipped skill changes are planned.

## R23. Deletion and retention

- Project deletion cascades every new table. Actions have no delete function; unwanted ones are dismissed.
- `AccountDeletionRepository` sets `assignee_user_id`, plan `author_user_id` and `analysis_enabled_by_user_id` to null, and sets `actor_user_id` and `created_by_user_id` to `DELETED_USER_ID`. A schedule stays on.
- Running jobs are already covered by `growth_jobs`.
- Answers are pruned after 13 months. Evidence and measurements stay as snapshots. Analyses and events are kept.
- Every App transfer: no exclusions. A moved run row is taken over, because its instance is "missing".

## Spec changes and user decisions

Spec changes 1-14 and decisions D-1 to D-4 were approved by the user on 2026-12-03, and `spec.md` contains the changes. D-5 (the default analysis cap) is open and blocks D2. The D-4 comparison run was approved as a spend, then dropped by the user on 2026-12-03 (T210); it blocks no PR. A PR starts when the PRs it depends on are merged and it has no open need.

**Spec changes**

1. FR-211 is stricter than scenario 1.3. Allow open → done and proposed → done via the source; one event is recorded. (R3)
2. Allow `in_progress → dismissed`, because a source can be dismissed while work is in progress. (R3)
3. Add the status `no_longer_applies`. A system return goes to Review (`proposed`); a user reopen of a done, measured or dismissed action goes to `open`. (R3)
4. For Content, "resolved" means published. A recommendation withdrawn without being solved never completes a kept action. (R4)
5. A1 and A3 add the missing source write path and the dismiss button on the Content page. (R4)
6. Schema "done" records "deployed, awaiting re-check", and the check is a separate confirmed step. (R4, R7)
7. Change "fan-out availability must be confirmed with a real response before planning" to "before F2 is announced". (R17)
8. Search Console page values are provisional for 3 days, then final. (R13)
9. "Wrong brand facts" use stored brand-analysis results; otherwise brand analysis is listed as missing data. (R8)
10. Key pages act as the structured stand-in for the free-text project goal. (R6)
11. FR-217 merges "other" and "unknown" in the label; two values are stored. (R12)
12. "Add to the content plan" adds a topic; the calendar follows on accept. (R17)
13. SC-009 "0 beyond the cap" becomes a measured upper bound per model call, with the job stopping after any overrun. (R8)
14. A resolved problem that comes back on a done or measured action reopens it to `open` with the reason. (R3, R6)

**User decisions**

- **D-1**: Approved. Existing chat tools that start paid jobs, and `mark_schema_deployed`, require approval. (R19)
- **D-2**: Approved. Existing MCP tools have no confirmation input and stay as they are. (R21)
- **D-3**: Approved. Visible "SAM" becomes "AI Agent", the beta gate is dropped, the `/sam` URL is kept. (R19)
- **D-4**: Approved as a spend of about $1.20 raw (planned total $1.208, hard limit $1.25), then dropped by the user on 2026-12-03 (T210), before any call. Any future run needs a new approval and the inputs in R18. It blocks no PR: F1 and F2 ship with current settings. It blocks only the comparison results and any later change to collection settings. (R18)
- **D-5**: Open. The default analysis cap, set after measuring 2–3 projects. (R8, R20)

D-5 blocks D2. Nothing else blocks a PR.

## To verify during implementation

Items marked early are the ones to settle first. The rest are the **[verify]** marks above.

**Early**

- The Think approval flow: a reload during approval, and the `continueLastTurn` override (R19). A short spike in B3. Fallback: no write tool and no paid-job tool in the chat; the chat links to the app, which asks for confirmation. The user is told before B3 merges.
- Whether the configured model accepts a history that starts with an assistant message (R19).
- The chat error body shape: how Think stores the terminal body, and that raw provider text never reaches the client (R19, T560).
- The scraper's `fan_out_queries` field: whether it exists, whether it appears without `force_web_search`, and whether Gemini's scraper has it. This is from search results only and needs one real response (R17).

**Other**

- The value of `ANALYSIS_CALL_MAX_USD`, by measuring real calls right after B1 (R8, T170). It is null until then.
- The default analysis cap, from 2–3 measured projects (R8, R20, D-5).
- The FR-405 comparison run: approved as a spend, then dropped by the user on 2026-12-03 (T210). Nothing to verify unless a new run is approved (R18, D-4).
