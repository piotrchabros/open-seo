# Data Model: Demand-Based Article Titles and Article SEO Checker

All changes are additive and exist in both `src/db/*.schema.ts` (SQLite/D1) and `src/db/pg/*.schema.ts` (Postgres), with one generated migration per dialect (`pnpm db:generate`). Latest migrations before this feature: SQLite 0105, Postgres 0083.

## content_items (changed)

New columns:

| Column | Type | Rules |
|---|---|---|
| `topic_id` | text, nullable | the content plan topic. **Not a foreign key**: `content_topics.action_id → growth_actions.content_item_id → content_items` would close a cycle, and the Every App move and the D1-to-Postgres script need an acyclic graph. Validated in code (the topic must belong to the same project); deleting a topic sets it to null in the same batch. Index `(project_id, topic_id)`. |
| `focus_keyphrase` | text, nullable | trimmed, 1–100 characters, NUL removed. |
| `seo_title` | text, nullable | at most 200 characters. Null means "use the title". |
| `meta_description` | text, nullable | at most 320 characters. |
| `slug` | text, nullable | lowercase letters, digits and hyphens, at most 100 characters. Null means "derived from the title". |
| `seo_score` | text enum `green|orange|red`, nullable | null until first scored. |
| `readability_score` | text enum `green|orange|red`, nullable | null until first scored. |
| `scored_version_id` | text, nullable | the version the scores belong to. Not a foreign key, to avoid a cycle with `content_versions`. |
| `revision_status` | text enum `used|not_used|skipped`, nullable | outcome of the last generation revision round; null when none ran. |
| `revision_red_before` | integer, nullable | red rules in the first draft. |
| `revision_red_after` | integer, nullable | red rules in the revision, null when skipped. |

Index `(project_id, focus_keyphrase)` for "previously used keyphrase".

## content_item_synonyms (new)

| Column | Type | Rules |
|---|---|---|
| `item_id` | text, not null | references `content_items.id`, on delete cascade |
| `position` | integer, not null | 0–4 |
| `phrase` | text, not null | trimmed, 1–100 characters |

Primary key `(item_id, position)`. At most 5 rows per item (FR-001). Replaced as a whole on save.

## content_versions (changed, no migration)

`kind` gains the value `revised` in `CONTENT_VERSION_KINDS` (`src/types/schemas/content.ts`). The column is a text enum without a database constraint, so no migration is needed.

## Account deletion and transfers

- `content_item_synonyms` is deleted with its item (cascade). The account deletion list in `src/server/account-deletion/` must include it if the list names tables explicitly.
- The Every App transfer moves non-excluded tables automatically; the new table has no `user_id` column.

## Derived, not stored

### Check result

```
ArticleCheck {
  seo: { score: "green" | "orange" | "red", rules: RuleResult[] }
  readability: { score: "green" | "orange" | "red", rules: RuleResult[] }
  stats: { words, sentences, paragraphs, images, internalLinks, outboundLinks, keyphraseCount, density }
}
RuleResult {
  id: RuleId                      // e.g. "keyphrase_introduction"
  color: "green" | "orange" | "red" | "na"
  value: string | number | null   // e.g. 0.3 (density %), 2 (images without alt)
  target: string | null           // e.g. "0.5–3%"
  locations: { paragraph?: number, heading?: number, image?: number }[]
  hint: string                    // one line, in English, like the rest of the app
}
```

`na` rules (no keyphrase, too short, no word list) are not counted in the score (FR-012, FR-014).

### Rule ids

SEO: `keyphrase_title`, `keyphrase_introduction`, `keyphrase_subheadings`, `keyphrase_density`, `keyphrase_density_paragraph`, `keyphrase_slug`, `keyphrase_meta_description`, `meta_description_length`, `seo_title_length`, `text_length`, `image_alt`, `image_alt_keyphrase`, `internal_links`, `outbound_links`, `links_per_paragraph`, `previously_used_keyphrase`.

Readability: `sentence_length`, `paragraph_length`, `subheading_distribution`, `passive_voice`, `transition_words`.

Thresholds are in contracts/checker.md.

### Title suggestion

```
TitleSuggestion { title, keyword, volume: number | null, impressions: number | null, polished: boolean }
```

Computed on request from `content_topic_keywords` and `keyword_metrics` in the project's market. Polished titles are returned, not stored; choosing one stores it as the new article's title.
