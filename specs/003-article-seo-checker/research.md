# Research: Demand-Based Article Titles and Article SEO Checker

All code facts were read in the repository on 2026-12-03. There were no NEEDS CLARIFICATION items: decisions A to E were approved by the user on 2026-12-03.

## R1. Where the checker runs

- **Decision**: one pure module, `src/shared/article-check/`, imported by the browser editor, the server (scores on save, MCP, generation revision) and tests. It takes `{ markdown, settings, language, projectDomain, usedKeyphrases }` and returns the rule results. It uses `marked`'s lexer (`marked.lexer`), which is pure JS and already a dependency, to get headings, paragraphs, lists, tables, images and links. Word counting uses `Intl.Segmenter`, as `page-analyzer.ts` does.
- **Rationale**: FR-016 needs identical rules everywhere, and FR-020 needs a result within one second without saving, so the rules must run in the browser. The existing readiness checks live under `src/server` and go through HTML parsing with `htmlparser2`; they have no paragraph or sentence data.
- **Alternatives**: a server function per keystroke (round trip per edit, harder to meet SC-001, and wasted Worker CPU); extending `runReadinessChecks` (server-only, page-oriented, no keyphrase logic).

## R2. Yoast licensing

- **Decision**: write every rule, threshold table and word list from scratch. The thresholds are the numbers Yoast documents publicly for its free plugin (for example 0.5–3% density, 300 words, 20-word sentences over 25%, 150-word paragraphs, 300 words per subheading, 120–156 character meta description, 10% passive voice, 30% transition words). Numbers are facts, not code.
- **Rationale**: Yoast's `yoastseo` package and its word lists are GPL-3; OpenSEO is MIT. Copying or bundling any of them would force a license change.
- **Alternatives**: depending on `yoastseo` (rejected: license); porting its word lists (rejected: same).

## R3. Keyphrase matching across word forms

- **Decision**: per-language normalizers in `src/shared/article-check/language/`. Polish: lowercase, keep diacritics for display but compare with a stem made by removing the longest matching ending from an OpenSEO-written list of Polish noun, adjective and verb endings, never shortening a word below 4 letters. English: lowercase and remove plural and simple verb endings (`s`, `es`, `ies`→`y`, `ed`, `ing`). Other languages: lowercase plus the existing 5-letter prefix rule of `keywordStems` in `topicGrouping.ts`. Stop words of the keyphrase are ignored. A match is all content-word stems of the keyphrase in order, with at most 2 other words between them, inside one sentence.
- **Rationale**: SC-003 (90% of 50 Polish inflected forms) is reachable with ending stripping; full lemmatization needs a dictionary of several MB, which the browser bundle cannot carry.
- **Alternatives**: a dictionary lemmatizer such as Morfeusz (too large, license); exact matching (fails "butów do biegania").

## R4. Readability word lists

- **Decision**: `src/shared/article-check/language/pl.ts` and `en.ts` each hold a transition word and phrase list and passive voice markers written for OpenSEO. Polish passive: a form of "zostać" or "być" followed within 2 words by a passive participle (endings `-ny`, `-na`, `-ne`, `-ni`, `-ty`, `-ta`, `-te`, `-ci`, `-ony`, `-ona`, `-one`, `-eni`). English passive: a form of "be" or "get" followed within 2 words by a word ending in `-ed` or a word from an OpenSEO list of irregular past participles. A language without a module shows these two rules as not available (FR-012).
- **Rationale**: the user asked for these rules only where they can be computed honestly.
- **Alternatives**: a model judging passive voice (paid, not deterministic).

## R5. What is stored

- **Decision**: add to `content_items`: `topic_id` (nullable, references `content_topics`, set null on delete), `focus_keyphrase`, `seo_title`, `meta_description`, `slug`, and the latest scores `seo_score` and `readability_score` (`green|orange|red`, nullable) plus `scored_version_id`. Synonyms go in a child table `content_item_synonyms (item_id, position, phrase)`, not in JSON. The full rule result is not stored; it is recomputed from the text.
- **Rationale**: the library needs scores without loading every body (FR-023); the AGENTS rules forbid relational data in JSON; the rule result is cheap to recompute and would go stale when rules change.
- **Alternatives**: a `content_item_seo` 1:1 table (an extra join for every item read with no benefit); storing results per version (stale after a rules change).

## R6. Linking an article to its topic

- **Decision**: the nullable `topic_id` on `content_items`, without a foreign key, because one would close the cycle `content_topics → growth_actions → content_items → content_topics`. `startActionContent` and the new "use this title" path set it. The default keyphrase (FR-002) and "previously used keyphrase" read it.
- **Rationale**: today the link goes topic → action → `growth_actions.content_item_id`, which does not exist for an article started from a title without an action.
- **Alternatives**: always creating an action (forces the Actions flow on a simple title choice).

## R7. Rule titles

- **Decision**: `src/server/features/content-plan/services/topicTitles.ts` picks up to 3 keywords of the topic: highest `keyword_metrics.search_volume` in the project's market, then most `search_impressions`, skipping keywords whose stems repeat an already chosen one. Each keyword goes into one language template: Polish and English each have 3 templates written for OpenSEO that keep the keyword in its base form (for example Polish "{Keyword} – poradnik", "{Keyword}: na co zwrócić uwagę", and a question keyword kept as a question). Other languages use the keyword itself with its first letter capitalized. Titles over 60 characters drop the template and keep the keyword.
- **Rationale**: FR-041 (no model), FR-045 (no purchase: `keyword_metrics` is already filled by the topic build).
- **Alternatives**: always using a model (paid, not available without a key).

## R8. Model title polish

- **Decision**: a paid, user-confirmed call modelled on `callModel` in `src/server/features/growth-analysis/services/analysisText.ts`: `withResearchAdmission`, `generateText` with `buildChatAgentModel(..., "low", MAX_PRICE)`, structured output, cost from `providerMetadata.openrouter.usage.cost`, billed with `billResearchSpend` under credit feature `content_generation`. Input is capped at 4,000 bytes (topic, 3 keywords with volumes, business overview, up to 5 competitor names); output at 400 tokens. With MAX_PRICE 2.5 / 10 USD per 1M tokens the hard bound is about $0.014, shown as the estimate. Each output title is validated (FR-043); a failed one keeps the rule title.
- **Rationale**: the closest existing paid pattern with a hard per-call bound.

## R9. Generation revision round

- **Decision**: a new `revise` step in `articleGenerationJob.ts` between `generate` and `save`, with the same single-attempt policy. It runs the checker on the rendered draft; with red rules it calls `generateBilled` with operation `article_revision`, the article JSON and only the red rules and hints, and the same `articleSchema` output. The revision is accepted only if it has no more red rules, keeps every `sourceIds` reference, adds no number absent from the draft and the sources, and adds no unverified paragraph. Both versions are saved: the draft as `generated`, the revision as the new version kind `revised`. `ARTICLE_ESTIMATED_CREDITS` grows to cover the second call. The revision is skipped, with a note on the item, when admission refuses it (no credits or allowance left).
- **Rationale**: FR-050 to FR-053; the first draft is never lost.
- **Alternatives**: free-text revision of the Markdown (loses `sourceIds` and unverified marks).

## R10. URL import metadata

- **Decision**: extend `readPageMarkdown` in `src/server/lib/scrape.ts` to also return the meta description, with a small extractor next to `extractTitle`, and derive the slug from the URL's last path segment. `readOptimizeSource` writes them as the item's SEO title, meta description and slug.
- **Rationale**: User Story 2, scenario 2.

## R11. MCP

- **Decision**: new read-only tool `check_article` (by `itemId`, or by `text`, `keyphrase` and optional `language` without saving); `update_content_item` gains `focusKeyphrase`, `synonyms`, `seoTitle`, `metaDescription` and `slug`; new tool `suggest_article_titles` (`topicId`, optional `polish` with `confirm`). New tools mean one plugin patch bump per PR that adds them.
- **Rationale**: FR-060 to FR-062 and the plugin version rules in AGENTS.md.

## R12. Scores and the library

- **Decision**: every server write that changes the body or the SEO settings recomputes and stores `seo_score`, `readability_score` and `scored_version_id` with the shared checker. `LibraryTable.tsx` shows the two scores as colored dots with a filter "Needs work".
- **Rationale**: FR-023 without loading bodies in the list.
