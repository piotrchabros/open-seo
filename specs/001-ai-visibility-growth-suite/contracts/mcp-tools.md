# Contract: MCP tools (FR-006)

## Shared rules

Every tool follows the same template, `submit-indexnow-urls.ts`:

- `inputSchema` includes `projectId: projectIdSchema`.
- `outputSchema` is `z.looseObject({...,...optionalMetaOutputSchema})`.
- The handler is `withMcpProjectAuth`, which calls the same service as the app.
- The response comes from `mcpResponse` with `buildProjectMeta(…, "/p/<id>/<page>")`.

Register each tool in `registerOpenSeoTools`. Each PR that adds tools bumps all three plugin.json files by one patch.

| Story | Tool | Annotations | Input | Output (structured) |
|---|---|---|---|---|
| US1 | `get_ai_visibility_metrics` | readOnly | `from, to, engines?, topic?, groupBy: 'engine'\|'topic'\|'prompt'` | metrics rows + movers |
| US2 | `run_ai_readiness_audit` | paid, not idempotent | `urls[]` | `{ auditId, status }` |
| US2 | `get_ai_readiness_audit` | readOnly | `auditId?` (default latest) | results with checks and fix text |
| US3 | `check_schema_markup` | paid (fetch) | `mode, url` | `{ checkId }` |
| US3 | `get_schema_recommendations` | readOnly | — | recommendations + latest findings |
| US3 | `generate_schema_markup` | free | `recommendationId` or `type` | `{ markup, instructions }` |
| US4 | `get_prompt_intelligence` | readOnly | filters | summary, funnel matrix, prompts |
| US4 | `update_prompt_classification` | mutation | `promptId, priority?, funnelStage?` | classification |
| US5 | `run_brand_analysis` | paid | `from?, to?` | `{ runId, estimatedCredits }` (`estimatedCredits` null self-hosted) |
| US5 | `get_brand_analysis` | readOnly | `runId?` | gaps, statements, sentiment trend |
| US6 | `list_knowledge` | readOnly | `base?, catalogId?, q?` | catalogs/documents with coverage |
| US6 | `add_knowledge_document` | mutation (text/url only; no file upload over MCP) | `catalogId, name, text?` or `url?` | `{ documentId }` |
| US7 | `get_content_recommendations` | readOnly | `type?` | recommendations |
| US7 | `list_content_items` | readOnly | `status?, q?` | items with status, generation status, publication URL |
| US7 | `generate_article` | paid | `promptId?` or `title?`, `documentIds?`, `style?` | `{ itemId, status, estimatedCredits }` (`estimatedCredits` null self-hosted) |
| US7 | `get_content_item` | readOnly | `itemId` | latest version + sources + status + citations |
| US8 | `get_ai_traffic` | readOnly | `from, to, view: 'overview'\|'ai'\|'seo'\|'sitemap'` | summary rows |
| US9 | `get_ai_ads` | readOnly | `engine, from, to` | ads summary + insights |

Output-schema contract tests run automatically over every registered tool. No per-tool round-trip tests are needed.
