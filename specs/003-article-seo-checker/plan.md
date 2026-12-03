# Implementation Plan: Demand-Based Article Titles and Article SEO Checker

**Branch**: `003-article-seo-checker` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/003-article-seo-checker/spec.md`

## Summary

Every content studio article gets a focus keyphrase, SEO fields and a live check modelled on the Yoast SEO plugin, written from scratch. Content plan topics get title suggestions built from their most searched keywords. Generated articles get one model revision round against the red rules.

Approach:

- **One pure checker** in `src/shared/article-check/`, used by the browser editor, the server, MCP and the generation job (research.md R1). It uses `marked`'s lexer and `Intl.Segmenter`; no new dependency.
- **Own rules and word lists**, with Yoast's publicly documented thresholds as numbers only (R2). No Yoast code.
- **Word forms by ending stripping** for Polish and English (R3, R4).
- **Store settings and scores, not results** (R5, R12). The rule result is recomputed from the text.
- **Titles by rules from stored data**; a model only polishes, on request and for a confirmed cost (R7, R8).
- **Revision as a new step of the existing article workflow**, keeping both versions (R9).

## Code facts behind this design

1. `content_items` has no keyphrase, SEO title, meta description, slug or topic column. The topic link today goes topic → `growth_actions.content_item_id`, set by `startActionContent` in `src/server/features/growth-actions/services/actionSteps.ts`, which uses the topic name as title.
2. `content_versions.kind` is a text enum without a database constraint (`CONTENT_VERSION_KINDS` in `src/types/schemas/content.ts`).
3. `contentReadiness.ts` parses Markdown with `marked` on the server only. The client renders Markdown with `react-markdown`. `analyzeHtml` in `src/server/lib/audit/page-analyzer.ts` counts words with `Intl.Segmenter` and splits internal and external links, but has no paragraph or sentence data.
4. The editor is a plain textarea in a TanStack form (`src/client/features/content/wizard/ArticleStep.tsx`, `ArticleEditor`). The library is `LibraryTable.tsx`.
5. `readPageMarkdown` in `src/server/lib/scrape.ts` returns the page title but not the meta description.
6. `articleGenerationJob.ts` runs in `GrowthJobWorkflow` with steps `start`, `generate`, `save`, `content-recommendations`. `generateBilled` produces a structured `articleSchema` with `sourceIds`. The estimate is the fixed `ARTICLE_ESTIMATED_CREDITS = 30` in `ContentService.ts`.
7. Topic keyword volumes live in `keyword_metrics` (per project, keyword, location and language), joined by `ContentTopicService.getTopic`; Search Console impressions live on `content_topic_keywords`.
8. `keywordStems` in `content-plan/services/topicGrouping.ts` is the only stemming today (5-letter prefix).
9. The closest paid small-call pattern is `callModel` in `src/server/features/growth-analysis/services/analysisText.ts`.
10. Current versions: plugin 1.0.49, SQLite migration 0105, Postgres migration 0083, last maintainer spec 0024.

## Technical Context

- **Language/Version**: TypeScript 5 strict, React 19
- **Dependencies**: TanStack Start, Router, Query and Form; Drizzle; `ai` v6 with the OpenRouter provider; `marked`; remeda. **No new dependencies.**
- **Storage**: D1 (SQLite) and Postgres in parity; one additive migration per dialect.
- **Testing**: Vitest with fixture articles; `createTestDb`; the schema-parity, migration and MCP output-schema tests.
- **Target**: Cloudflare Workers (hosted, self-host, Every App) and Docker/Postgres.
- **Type**: single full-stack app.
- **Performance**: the check of a 3,000-word article finishes in under 50 ms in the browser, so the editor updates within 1 s of the last keystroke (debounce 400 ms).
- **Constraints**: no GPL code or word lists; 100 bound parameters per D1 statement; tenant scoping on every read and write; the checker is pure and deterministic.
- **Scale**: articles up to the existing 50,000-character limit; up to 5 synonyms; 3 titles per topic.

## Constitution Check

The constitution file is an unfilled template, so there are no constitution gates. The repository rules in AGENTS.md apply instead and are met:

- Server function → service → repository for new backend functions: yes.
- Dual-dialect, additive schema: yes (data-model.md).
- Normalized data, no relational data in JSON: synonyms are a child table.
- Zod at trust boundaries: every new input.
- Plugin bump for new MCP tools: B1 and C1 each bump once.
- Specs under `docs/maintainers/specs/` as public design records: E1 adds 0025.

Re-check after design: passes.

## Project Structure

### Documentation (this feature)

```text
specs/003-article-seo-checker/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── checker.md
│   └── interfaces.md
└── tasks.md            # created by /speckit-tasks
```

### Source code (repository root)

```text
src/shared/article-check/            # new: pure checker (R1)
├── index.ts                         # checkArticle()
├── text.ts                          # Markdown tokens, paragraphs, sentences, words, links, images
├── keyphrase.ts                     # matching (R3)
├── rules/seo.ts
├── rules/readability.ts
├── score.ts
├── hints.ts
└── language/{index,pl,en}.ts        # endings, stop words, transition words, passive markers (R4)

src/db/content.schema.ts, src/db/pg/content.schema.ts      # new columns, content_item_synonyms
drizzle/sqlite/0106_*.sql, drizzle/pg/0084_*.sql            # generated
src/types/schemas/content.ts                                # seo schemas, "revised" kind
src/server/features/content/repositories/ContentRepository.ts
src/server/features/content/services/ContentService.ts      # saveSeo, scores on save, import metadata
src/server/features/content/services/contentScores.ts       # new: server wrapper around checkArticle
src/server/features/content/services/articleGenerationJob.ts  # revise step (R9)
src/server/lib/scrape.ts                                    # meta description (R10)
src/server/features/content-plan/services/topicTitles.ts    # new: rule titles (R7)
src/server/features/content-plan/services/topicTitlePolish.ts # new: paid polish (R8)
src/server/features/growth-actions/services/actionSteps.ts  # set topic_id and keyphrase
src/serverFunctions/content.ts, src/serverFunctions/contentPlan.ts
src/server/mcp/tools/content-check-tools.ts                 # new: check_article
src/server/mcp/tools/content-write-tools.ts                 # update_content_item fields
src/server/mcp/tools/content-plan-tools.ts                  # suggest_article_titles
src/server/mcp/server.ts, src/server/features/sam/samChatTools.ts
src/client/features/content/wizard/ArticleStep.tsx          # live check panel
src/client/features/content/check/                          # new: CheckPanel, SeoFields, KeyphraseField
src/client/features/content/LibraryTable.tsx                # score dots, Needs work filter
src/client/features/content/plan/TopicSheet.tsx             # titles block
web/content/docs/                                           # user docs (E1)
docs/maintainers/specs/0025-article-seo-checker.md          # design record (E1)
```

**Structure Decision**: the existing single full-stack app layout; the only new top-level module is `src/shared/article-check/`, because it runs on both sides.

## Delivery

| PR | Stories | Contents | Depends on | Plugin |
|---|---|---|---|---|
| A1 | US1 | Pure checker, language modules, fixtures and tests (SC-002, SC-003) | — | — |
| A2 | US1, US2 | Schema and migrations, repository, `saveContentSeo`, scores on save, import metadata, library scores | A1 | — |
| A3 | US1, US2 | Editor: SEO fields, keyphrase suggestions, live check panel | A2 | — |
| B1 | US5 | `check_article`, `update_content_item` fields, AI Agent tool map | A2 | bump |
| C1 | US3 | Rule titles, `getTopicTitles`, `createArticleFromTitle`, topic sheet block, `topic_id` and keyphrase from `startActionContent`, `suggest_article_titles` without polish | A2 | bump |
| C2 | US3 | Paid title polish with estimate and confirmation | C1 | — |
| D1 | US4 | Revision step, `revised` versions, estimate, item revision status | A2 | — |
| E1 | all | User docs and maintainer spec 0025 | A3, B1, C1, D1 | — |

A1 first. A3, B1, C1 and D1 can run in parallel after A2; C2 after C1; E1 last.

## Complexity Tracking

No deviations from the repository rules.
