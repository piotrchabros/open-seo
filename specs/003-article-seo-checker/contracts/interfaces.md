# Contract: Server Functions and MCP Tools

Every server function and tool is scoped to a project the caller can access (`projectId`), like the existing content functions.

## Server functions (`src/serverFunctions/content.ts`, `src/serverFunctions/contentPlan.ts`)

| Function | Method | Input beyond `projectId` | Output | Cost |
|---|---|---|---|---|
| `getContentItem` (changed) | GET | `itemId` | adds `seo: { focusKeyphrase, synonyms[], seoTitle, metaDescription, slug, seoScore, readabilityScore }`, `usedKeyphrases[]`, `projectDomain`, `keyphraseSuggestions[]` (FR-003, only when no keyphrase) | Free |
| `saveContentSeo` (new) | POST | `itemId, focusKeyphrase?, synonyms?[0..5], seoTitle?, metaDescription?, slug?` | the updated `seo` block with fresh scores | Free |
| `saveContentVersion` (changed) | POST | unchanged | also returns the fresh scores | Free |
| `listLibrary` (changed) | GET | adds `needsWork?: boolean` | each row adds `seoScore`, `readabilityScore` | Free |
| `getTopicTitles` (new) | GET | `topicId` | `{ titles: TitleSuggestion[], volumesMissing: boolean, polishEstimateUsd: number \| null }` | Free |
| `polishTopicTitles` (new) | POST | `topicId, maxCostUsd` | `{ titles: TitleSuggestion[], costUsd }` | Paid, confirmed (refused when the estimate exceeds `maxCostUsd`) |
| `createArticleFromTitle` (new) | POST | `topicId, title, keyword` | `{ itemId }` with `topic_id`, title and focus keyphrase set; no prompt-proposal call | Free |

Validation is Zod at the boundary, with the limits of data-model.md.

## MCP tools

| Tool | Read-only | Input | Output | Notes |
|---|---|---|---|---|
| `check_article` (new) | yes | `projectId` and either `itemId`, or `text`, `keyphrase?`, `synonyms?`, `title?`, `metaDescription?`, `slug?`, `language?` | `ArticleCheck` (data-model.md) | Free; saves nothing. Without `language`, the project's language is used. |
| `update_content_item` (changed) | no | adds `focusKeyphrase`, `synonyms`, `seoTitle`, `metaDescription`, `slug` | adds the `seo` block | Free |
| `suggest_article_titles` (new) | no when `polish` | `projectId, topicId, polish?: boolean, confirm?: boolean` | titles; with `polish` and no `confirm`, a preview of the cost | Paid only with `polish` and `confirm: true` |

`get_content_item` also returns the `seo` block. The in-app AI Agent gets `check_article` through `samChatTools.ts`; `suggest_article_titles` with `polish` needs approval there like other paid tools.

## Plugin version

`check_article` and `suggest_article_titles` are new tools: one patch bump per PR that adds them (AGENTS.md), keeping the three plugin manifests on the same version.

## Generation

`generate_article` and `generateArticle` are unchanged in shape. Their estimate (`estimatedCredits`) grows to include the revision round. The item view adds `revision: { status: "used" | "not_used" | "skipped", redBefore, redAfter } | null`.
