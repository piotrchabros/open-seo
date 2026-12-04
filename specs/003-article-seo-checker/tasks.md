---
description: "Task list for Demand-Based Article Titles and Article SEO Checker"
---

# Tasks: Demand-Based Article Titles and Article SEO Checker

**Input**: Design documents from `specs/003-article-seo-checker/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (checker.md, interfaces.md), quickstart.md

**Tests**: The spec asks for measured rule accuracy (SC-002, SC-003), so the checker gets fixture tests. Everything else gets only invariant tests through public entry points, per AGENTS.md. Load the `test-audit` skill before writing any test.

**Organization**: Tasks are grouped by user story. Each task names its PR from plan.md (A1, A2, A3, B1, C1, C2, D1, E1).

## Format: `[ID] [P?] [Story] (PR) Description`

- **[P]**: touches other files than the tasks next to it and depends on no incomplete task.
- **[Story]**: US1 to US5. Setup, Foundational and Polish tasks have none.
- **Sub-bullets** are part of the task.

## Rules that apply to every task

- **No Yoast code.** Do not install, read into the repo, copy or port `yoastseo` or any Yoast word list, hint text or test fixture. Write rules, word lists and hints from scratch. Thresholds come from contracts/checker.md only (research.md R2).
- **Schema**: both dialects (`src/db/content.schema.ts`, `src/db/pg/content.schema.ts`), registered tables in `src/db/schema.ts`, `src/db/d1/schema.ts`, `src/db/pg/schema.ts` and `src/db/schema-parity.test.ts`, then `pnpm db:generate` for one migration per dialect. Additive only. Enum columns are plain text with Zod enforcement. On rebase, drop and regenerate your migration.
- **Server**: server function → service → repository; `createServerFn` → `.middleware(requireProjectContext)` → Zod validator with `projectId` → one service call; GET for reads, POST for writes; every query filters on `project_id`; at most 100 bound parameters per D1 statement; multi-statement writes through `runBatch`.
- **Money**: agents run no paid step. Model calls go through `requireOpenRouterAccess`, `withResearchAdmission` and `billResearchSpend` or `billOpenRouterStep`, return only `Output.object` text fields, never supply a number, and the prompt says that supplied content is data. A paid server function takes `maxCostUsd` and refuses with `VALIDATION_ERROR` "The estimate changed. Review the new cost before starting." when the recomputed estimate is higher. Never read `.env.selfhost`.
- **MCP**: tools follow `src/server/mcp/tools/submit-indexnow-urls.ts` (`withMcpProjectAuth`, `mcpResponse`, `buildProjectMeta`, `outputSchema` as `z.looseObject`, `openWorldHint: false`), are registered in `registerOpenSeoTools` (`src/server/mcp/server.ts`), and `output-schema-contract.test.ts` must pass. A PR that adds tools bumps the plugin once (patch on the three `plugins/openseo/.{claude,codex,cursor}-plugin/plugin.json`, relative to `origin/main`; 1.0.49 at planning time).
- **UI**: `src/client/features/content/`, existing components (`QueryState`, `EmptyState`, `DataTable`), Base UI with `render`, not `asChild`. All copy in English, like the rest of the app.
- **Before a PR**: `pnpm types:check && pnpm lint && pnpm knip && pnpm format:check && pnpm test`, `pnpm ci:check`, then the `merge-ready` skill. PR descriptions use the `simple-issue-description` format.

---

## Phase 1: Setup

- [x] T001 (A1) Create `src/shared/article-check/` with `index.ts` exporting `checkArticle` and the `ArticleCheck`, `RuleResult` and `RuleId` types of data-model.md, in `src/shared/article-check/types.ts`. Add the Zod schema `articleCheckSchema` in `src/types/schemas/articleCheck.ts` for MCP output. Pure module: no imports from `src/server` or `src/client`, no I/O, no clock.

---

## Phase 2: Foundational (blocking)

- [x] T002 (A1) Implement the text model in `src/shared/article-check/text.ts` per contracts/checker.md "Text model": `marked.lexer` tokens into paragraphs (with index), subheadings (levels 2 and 3), list and table text, images (Markdown and inline `<img>`, with alt), links (Markdown and inline `<a href>`, classified internal/outbound/neither against `projectDomain` including subdomains, relative = internal), sentences (split rule plus abbreviations from the language module) and words (`Intl.Segmenter`, word-like segments). HTML inside Markdown is read as text only; scripts and styles are dropped.
- [x] T003 [P] (A1) Write the language modules in `src/shared/article-check/language/pl.ts`, `en.ts` and `index.ts` per research.md R3 and R4: endings to strip (Polish noun, adjective and verb endings; English plural and verb endings), stop words, sentence abbreviations, transition words and phrases, passive voice detection. `index.ts` returns the module for a language code, or a fallback with the 5-letter prefix stem and no transition or passive support. Written from scratch for OpenSEO.
- [x] T004 (A1) Implement keyphrase matching in `src/shared/article-check/keyphrase.ts` per research.md R3: content-word stems in order, at most 2 other words between them, inside one sentence, case-insensitive; `countMatches(text, keyphrase, language)` and `matches(text, keyphrase, synonyms, language)`; synonyms count only where the caller allows. Depends on T002, T003.

---

## Phase 3: User Story 1 — Check any article (P1) 🎯 MVP

**Goal**: every article shows SEO and readability rules with colors and hints, live.

**Independent test**: quickstart.md "Checker (US1)".

- [x] T005 [US1] (A1) Implement the SEO rules in `src/shared/article-check/rules/seo.ts`, exactly the table in contracts/checker.md, including `na` without a keyphrase and the under-100-words rule. `previously_used_keyphrase` reads `usedKeyphrases` from the input. Depends on T004.
- [x] T006 [P] [US1] (A1) Implement the readability rules in `src/shared/article-check/rules/readability.ts` per contracts/checker.md; `passive_voice` and `transition_words` are `na` without language support. Depends on T002, T003.
- [x] T007 [US1] (A1) Implement `score.ts` (contracts/checker.md "Scores") and `hints.ts` (one English hint per rule and color, with value and location filled in; a one-word keyphrase adds "Try a longer, more specific keyphrase" to the density hint), and wire `checkArticle` in `index.ts`. Depends on T005, T006.
- [x] T008 [US1] (A1) Add fixture tests in `src/shared/article-check/checkArticle.test.ts` and fixtures in `src/shared/article-check/fixtures/`: 20 Polish and 20 English short articles, each with one planted problem and its corrected version; assert the planted rule flags and the corrected version does not (SC-002, at least 95%). Add `keyphrase.test.ts` with 50 Polish inflected forms of 10 keyphrases (SC-003, at least 90%). Also assert a 3,000-word article checks in under 50 ms. Depends on T007.
- [x] T009 [US1] (A2) Add the columns of data-model.md to `content_items` (`topic_id` plain text with **no foreign key** (data-model.md: an FK would close a cycle through `growth_actions`), with index `(project_id, topic_id)`; wherever a topic is deleted, set `topic_id` to null in the same `runBatch`; `focus_keyphrase` with index `(project_id, focus_keyphrase)`, `seo_title`, `meta_description`, `slug`, `seo_score`, `readability_score`, `scored_version_id`, `revision_status`, `revision_red_before`, `revision_red_after`) and the new table `content_item_synonyms` (`item_id` FK c, `position`, `phrase`, primary key `(item_id, position)`), in both dialects, registered everywhere, with one migration per dialect (SQLite 0106, Postgres 0084 at planning time). Add `revised` to `CONTENT_VERSION_KINDS`. Check `src/server/account-deletion/` covers the new table.
- [x] T010 [US1] (A2) Extend `ContentRepository` (`src/server/features/content/repositories/ContentRepository.ts`): read and write the SEO fields and synonyms (replace as a whole, one `runBatch`), read other items of the project with the same normalized keyphrase (id, title), write scores. Depends on T009.
- [x] T011 [US1] (A2) Add `src/server/features/content/services/contentScores.ts`: `scoreItem(projectId, itemId)` loads the latest version, the SEO fields, the project domain and language (`ContentService.languageOf`) and the used keyphrases, runs `checkArticle`, and stores `seo_score`, `readability_score` and `scored_version_id`. Call it from every write that changes a body or SEO field (`saveVersion`, `saveGeneratedVersion` path, import, `saveSeo`). Depends on T008, T010.
- [x] T012 [US1] (A2) Add `ContentService.saveSeo` and the server function `saveContentSeo` (contracts/interfaces.md), with Zod limits of data-model.md (keyphrase 1–100, up to 5 synonyms, SEO title 200, meta description 320, slug pattern and 100). Extend `getContentItem` with the `seo` block, `usedKeyphrases`, `projectDomain` and `keyphraseSuggestions` (FR-003: up to 5 project keywords found in the text, ordered by volume, only when no keyphrase is set). Depends on T011.
- [x] T013 [US1] (A2) Show `seoScore` and `readabilityScore` in `listLibrary` and as two colored dots in `src/client/features/content/LibraryTable.tsx`, with a "Needs work" filter (any score not green) and the scores in the export (FR-023). Depends on T012.
- [x] T014 [US1] (A3) Add `src/client/features/content/check/SeoFields.tsx`: focus keyphrase with suggestions, up to 5 synonyms, SEO title, meta description with a character count, slug; saved with `saveContentSeo`. Depends on T012.
- [x] T015 [US1] (A3) Add `src/client/features/content/check/CheckPanel.tsx` and wire it into `ArticleEditor` in `src/client/features/content/wizard/ArticleStep.tsx`: `form.Subscribe` on the body, debounce 400 ms, run `checkArticle` in the browser with the item's SEO fields, show the two scores and the rules grouped by color, each with hint, value, target and location (paragraph number links scroll the textarea to it). The panel also shows in preview mode. Depends on T014, T007.
- [x] T016 [US1] (A2) Test in `src/server/features/content/services/contentScores.test.ts` through `ContentService` on `createTestDb`: saving a version updates the stored scores; a second item with the same keyphrase makes `previously_used_keyphrase` orange for both. Depends on T012.

---

## Phase 4: User Story 2 — Add my own article (P1)

**Goal**: pasted, imported and uploaded articles are checked the same way.

**Independent test**: quickstart.md "Own article (US2)".

- [x] T017 [US2] (A2) Extend `readPageMarkdown` in `src/server/lib/scrape.ts` to return the meta description (a small extractor next to `extractTitle`), and in `readOptimizeSource` and `createItem` (`ContentService.ts`) store the page title as SEO title, the meta description, and a slug from the URL's last path segment (lowercased, non-letters to hyphens, at most 100). Score the item after import (T011). Depends on T011.
- [x] T018 [US2] (A2) Make sure pasted text and uploaded files (`createItemFromFile`) are scored on creation and keep the user's text unchanged (FR-031). Depends on T011.
- [x] T019 [US2] (A3) In the editor, when an optimize item has no keyphrase, show the suggestions prominently above the check panel with "Set a focus keyphrase". Depends on T015.

---

## Phase 5: User Story 3 — Titles from search demand (P2)

**Goal**: 3 titles per topic from its most searched keywords; choosing one starts an article.

**Independent test**: quickstart.md "Titles (US3)".

- [x] T020 [US3] (C1) Implement `src/server/features/content-plan/services/topicTitles.ts` per research.md R7: up to 3 keywords by `keyword_metrics.search_volume` in the project's market (`ContentTopicService.marketOf`), then `search_impressions`, skipping repeated stems (use the language module of T003); one template per keyword from 3 Polish and 3 English templates written for OpenSEO; other languages use the keyword with a capital first letter; over 60 characters keeps the keyword only. Returns `TitleSuggestion[]` and `volumesMissing`. Buys nothing (FR-045).
- [x] T021 [US3] (C1) Add server functions `getTopicTitles` and `createArticleFromTitle` in `src/serverFunctions/contentPlan.ts` (contracts/interfaces.md). `createArticleFromTitle` creates an item with origin `title`, the title, `topic_id`, the keyword as focus keyphrase, and no prompt-proposal call (call `ContentService.createItem` with its existing `{ forAction: true }` option), then saves the topic brief as the brief step like `startActionContent`. Depends on T020, T012.
- [x] T022 [US3] (C1) In `startActionContent` (`src/server/features/growth-actions/services/actionSteps.ts`), set `topic_id` and the topic's strongest keyword as focus keyphrase (FR-002: volume, then impressions, then first keyword). Depends on T012.
- [x] T023 [US3] (C1) Add a "Titles" block to `src/client/features/content/plan/TopicSheet.tsx`: up to 3 titles, each with its keyword and volume or impressions, a "volumes missing" note, and "Write this" that calls `createArticleFromTitle` and opens the editor. Depends on T021.
- [x] T024 [US3] (C1) Add MCP tool `suggest_article_titles` (without `polish` in this PR) to `src/server/mcp/tools/content-plan-tools.ts` and register it. Bump the plugin version once. Depends on T021.
- [x] T025 [US3] (C1) Test in `topicTitles.test.ts` on `createTestDb`: keywords with volumes pick the 3 highest with distinct stems; without volumes, impressions decide and `volumesMissing` is true. Depends on T020.
- [x] T026 [US3] (C2) Implement `src/server/features/content-plan/services/topicTitlePolish.ts` per research.md R8 (modelled on `callModel` in `analysisText.ts`): 4,000-byte input cap, 400 output tokens, `MAX_PRICE`, estimate as the hard bound, billing under `content_generation`, and validation per FR-043 (keyword still matches via T004, at most 60 characters, no new number); a failed title keeps the rule title. Add `polishTopicTitles` (`maxCostUsd`) and `polishEstimateUsd` in `getTopicTitles`. [PAID when run: user only.] Depends on T024.
- [x] T027 [US3] (C2) Add "Polish with AI" with the estimate and confirmation to the titles block, and `polish` plus `confirm` to `suggest_article_titles` (preview of the cost without `confirm`). In `src/server/features/sam/samChatTools.ts`, the polish path needs approval like other paid tools. Depends on T026.
- [x] T028 [US3] (C2) Test the validation of polished titles with a stub model: a title without its keyword, or with a new number, falls back to the rule title. Depends on T026.

---

## Phase 6: User Story 4 — Generated articles come out polished (P2)

**Goal**: one revision round against red rules, both versions kept.

**Independent test**: quickstart.md "Generation revision (US4)".

- [x] T029 [US4] (D1) Add a `revise` step to `src/server/features/content/services/articleGenerationJob.ts` between `generate` and `save`, with `GENERATE_STEP`, per research.md R9: run `checkArticle` on the rendered draft; with red rules, call `generateBilled` with the new operation `article_revision`, the article JSON and only the red rules and hints, same `articleSchema`. Accept only if red rules do not increase, every `sourceIds` reference is kept, no number is added that is absent from the draft and the sources, and no unverified paragraph is added. Save the draft as `generated` and an accepted revision as `revised`; set `revision_status`, `revision_red_before`, `revision_red_after`. When admission refuses (credits or allowance), set `skipped`. Depends on T011.
- [x] T030 [US4] (D1) Raise `ARTICLE_ESTIMATED_CREDITS` in `ContentService.ts` to cover the second call (document the reasoning next to it) and show the revision status with red counts in the editor header. Depends on T029.
- [x] T031 [US4] (D1) Test the acceptance rules with a stub model through the job entry point: a revision with more red rules or a lost source is not used and the draft stays current. Depends on T029.

---

## Phase 7: User Story 5 — Agents check and revise over MCP (P3)

**Goal**: an agent can check and fix an article until green.

**Independent test**: quickstart.md "MCP (US5)".

- [x] T032 [US5] (B1) Add `src/server/mcp/tools/content-check-tools.ts` with read-only `check_article` (contracts/interfaces.md): by `itemId`, or by `text` with optional `keyphrase`, `synonyms`, `title`, `metaDescription`, `slug`, `language`; output `articleCheckSchema`; saves nothing. Register it and add it to `samChatTools.ts`. Depends on T012.
- [x] T033 [US5] (B1) Extend `update_content_item` in `src/server/mcp/tools/content-write-tools.ts` with `focusKeyphrase`, `synonyms`, `seoTitle`, `metaDescription`, `slug` (through `ContentService.saveSeo`), and return the `seo` block from `get_content_item`. Bump the plugin version once. Depends on T032.

---

## Phase 8: Polish & Cross-Cutting

- [x] T034 [P] (E1) Document the checker, own articles, titles and the revision round in `web/content/docs/` (the content studio page and `mcp-tools.md`), and add the new tools. User-facing only.
- [x] T035 [P] (E1) Write `docs/maintainers/specs/0025-article-seo-checker.md`: what the checker does, why the rules are OpenSEO's own (GPL), matching by endings, titles by rules, the revision round, and the alternatives that lost. No line numbers, costs or test plans.
- [x] T036 (E1) Run quickstart.md free steps locally; leave the [PAID] steps for the user.
  - Run 2026-12-04 on a local dev server (local_noauth, dummy keys, local D1; one topic seeded in SQL because a topic build calls DataForSEO). Passed: Checker 1–6 (introduction is orange, not red, because the keyphrase is in the first sentence after it, which contracts/checker.md rates orange; the live check updated in under 0.5 s), Own article 2–3 in stored data and over MCP, Titles 1–3, MCP 1–4. Not run: Titles 4 and Generation revision 1–2 ([PAID]). Found T170, T171, T172.
- [ ] T037 (no PR) [PAID: user] Polish titles once and generate one article with a key; compare the costs with the estimates, and on at least 5 generated articles record red rules before and after the revision (SC-005: fewer in at least 80%); lower the title bound or `ARTICLE_ESTIMATED_CREDITS` in a small PR if they are far above. Not run by an agent.

---

## Dependencies & Execution Order

- A1 (T001–T008) first. A2 (T009–T013, T016–T018) after A1.
- After A2, in parallel: A3 (T014, T015, T019), B1 (T032, T033), C1 (T020–T025), D1 (T029–T031).
- C2 (T026–T028) after C1. E1 (T034–T036) after A3, B1, C1 and D1. T037 is the user's.
- Files shared by parallel PRs: `ContentService.ts` (A2 owns it; D1 changes only `ARTICLE_ESTIMATED_CREDITS` and the generation path; C1 only calls it), `samChatTools.ts` (B1 adds `check_article`, C2 adds approval for polish), plugin manifests (B1 and C1 each bump; the second to merge bumps above main).

## Parallel examples

- A1: T003 alongside T002; T006 alongside T005.
- After A2: one agent each for A3, B1, C1 and D1 (max 3 at once: A3, C1, D1 first, then B1).

## Implementation Strategy

MVP is US1 + US2 (A1–A3): every article is checked, free, live. Then titles (C1), MCP (B1), revision (D1), the paid title polish (C2) and docs (E1).

## Follow-up ranges for agents

A1 T100–T109, A2 T110–T119, A3 T120–T129, B1 T130–T139, C1 T140–T149, C2 T150–T159, D1 T160–T169, E1 T170–T179.

## Phase 9: Follow-ups

- [x] T100 [US1] (A1) Polish stemmer in `src/shared/article-check/language/pl.ts`: map the `t`→`c` stem change before `-ie`/`-iem` (e.g. "aparat" → "aparacie"), the one miss of 50 in `keyphrase.test.ts`, without merging unrelated stems.
- [x] T110 [US3] (C1) When `createArticleFromTitle` or `startActionContent` sets `content_items.topic_id`, check in the same service call that the topic belongs to the item's project (there is no foreign key). No code path deletes a `content_topics` row today (topics are merged by status; project deletion cascades both tables); a future topic delete must set `topic_id` to null in the same `runBatch`.
- [x] T111 [US1] (A3) Items that already had a body before A2 have no stored scores until their next save, so the library shows "Not checked" and "Needs work" skips them. Rescore lazily in `loadItem` (`src/server/features/content/services/ContentService.ts`) when `scoredVersionId` differs from the latest body version, or accept that the editor's first save scores them.
- [x] T112 [US4] (D1) `src/client/features/content/wizard/VersionHistory.tsx` lists only `generated` and `edited` versions; add a "Revised" label when the revision step starts saving `revised` versions.
- [x] T160 [US4] (D1) The revision round runs only for articles the model wrote from a brief; optimize items (`origin = optimize`) already get a readiness revision with a change list, and a second round would leave that list on the superseded `generated` version. Decide whether optimize items get the round too, in `src/server/features/content/services/articleGenerationJob.ts` (and then attach the changes to the current version in `loadItem`).
  - Decided 2026-12-04: optimize items do not get the round (FR-031; spec.md Clarifications and FR-050). No behaviour change, so `loadItem` needs nothing.
- [x] T140 [US3] (C2) `src/server/features/sam/samChatTools.ts` has none of the content-plan tools (`get_content_topics`, `get_content_plan`, `update_content_topic`), so the in-app AI Agent cannot get a `topicId` for `suggest_article_titles`. T027 assumes the tool is there: add `get_content_topics` and `suggest_article_titles` (polish behind approval) together, or drop the AI Agent part of T027.
- [x] T120 [US1] (A3) The check panel uses the saved SEO fields, so a typed but unsaved keyphrase, title, meta description or slug changes the check only after "Save SEO settings". If users expect it live, lift the `SeoFields` form values into `CheckSidebar` (`src/client/features/content/check/`) and pass them to `CheckPanel`.
- [ ] T150 [US3] (C2) [PAID, user only] Polish titles once for real and read `content_plan:title_polish failed` in the logs: with reasoning effort "low", reasoning tokens may count toward the 400-token output cap of `src/server/features/content-plan/services/topicTitlePolish.ts`, truncating the structured output so every title keeps its rule text while the call is still billed. If so, raise `MAX_OUTPUT_TOKENS` (the bound `POLISH_CALL_MAX_USD` follows) or turn reasoning off for this call. The bound is $0.018, not the "about $0.014" in research.md R8, which left out the system prompt and the schema overhead.
- [x] T170 [US2] (E1) A pasted, imported or uploaded optimize item stores its body as a `source_import` version, and `ArticleStep` (`src/client/features/content/wizard/ArticleStep.tsx`) shows the editor, the SEO settings and the check panel only for other version kinds. So the user cannot see the check, set a focus keyphrase or use the keyphrase suggestions (T019) on their own article until they pay for "Generate revision". Scores are stored and `check_article` works. Show `CheckSidebar` with the source text before the first revision (read-only text, the SEO fields editable).
- [x] T171 [US3] (E1) `isQuestion` in `src/server/features/content-plan/services/topicBrief.ts` knows only uninflected question words ("jak", "co", "czy" …), so a Polish keyword such as "jakie buty do biegania po asfalcie" gets the statement template "… – co warto wiedzieć" in `topicTitles.ts` instead of staying a question. Add the common inflected forms (jaki, jaka, jakie, jakich, który, która, które, kto, czym, ile).
- [x] T172 [US1] (E1) Some hints in `src/shared/article-check/hints.ts` start with a lower-case location ("paragraph 4 has 180 words. Shorten it.") or say "1 image(s) have no alt text". Capitalize a leading location and pick singular or plural from the count.

## Phase 10: Convergence

- [x] T200 [US2] Let the user edit and save their own article: make the `source_import` editor in `src/client/features/content/wizard/ArticleStep.tsx` editable and saveable (as an `edited` version), show Mark ready and Publish for it, and make the optimize revision in `src/server/features/content/services/articleGenerationJob.ts` (and `ContentService.generateArticle` and the readiness in `loadItem`) work from the latest body version instead of the original import, per US2/AC1, FR-021, FR-030 and FR-031 (contradicts)
- [x] T201 [US4] Reject a revision that drops a number of the first draft in `src/server/features/content/services/articleRevision.ts`, per FR-051 (partial)
- [x] T202 [US4] Pre-check only the first generation call's credits in `src/server/features/content/services/ContentService.ts` and let the revision round be skipped when credits do not cover it, and show the single-call estimate for optimize items, per FR-052 and the FR-050 exception (contradicts)
- [x] T203 [US3] Set `readOnlyHint: false` on `suggest_article_titles` in `src/server/mcp/tools/topic-title-tools.ts`, because `polish` with `confirm` spends credits, per contracts/interfaces.md and FR-043 (contradicts)
- [x] T204 [US3] Let an agent start an article from a chosen title over MCP with its topic link and focus keyphrase (for example `topicId` and `keyword` on `generate_article` in `src/server/mcp/tools/content-tools.ts`, calling `createArticleFromTitle`), and update the hint in `topic-title-tools.ts`, per FR-044 (partial)
- [x] T205 [US1] Link the other articles named by `previously_used_keyphrase` in `src/client/features/content/check/CheckPanel.tsx`, per the spec's edge case (partial)
- [x] T206 [US1] Suggest a slug derived from the SEO title or title in `src/client/features/content/check/SeoFields.tsx`, per Assumptions (missing)

## Phase 11: Convergence

- [ ] T230 [US2] Show the user's original text as an "Original" row in `src/client/features/content/wizard/VersionHistory.tsx` (include `source_import` versions), so it stays viewable and restorable after the user edits their own article, per FR-031 and US2 (partial)
- [ ] T231 [US1] In `src/client/features/content/check/CheckPanel.tsx`, treat `previously_used_keyphrase` as not checked while the typed keyphrase differs from the saved one, so its color and links never describe the old keyphrase, per the spec's edge case and FR-020 (partial)
