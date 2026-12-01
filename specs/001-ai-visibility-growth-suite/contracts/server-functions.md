# Contract: Server functions (app UI)

## Shared rules

All functions follow the same pattern:

`createServerFn` → `requireProjectContext` (or `requireAuthenticatedContext` for org-scoped knowledge calls) → Zod validator with `projectId` → service.

- Zod schemas live in `src/types/schemas/<feature>.ts`.
- Reads use GET and mutations use POST. `getAiVisibilityResults` and `getAiVisibilitySources` are reads that use POST.
- Errors are `AppError` codes: `NOT_FOUND`, `VALIDATION_ERROR`, `INSUFFICIENT_CREDITS`, `ALLOWANCE_EXHAUSTED` (new code), `CONFLICT`, `LLM_NOT_CONFIGURED`.
- Paid calls return `{ estimatedCredits }` from a `estimate*` sibling when the cost is not trivial (FR-003).

| Story | File | Function | Method | Input (beyond `projectId`) | Output |
|---|---|---|---|---|---|
| US1 | `serverFunctions/aiVisibilityMetrics.ts` | `getAiVisibilityMetrics` | GET | `from, to, engines?, topic?` | `{ overall, byEngine[], byTopic[], byPrompt[] }` with `visibility, reachIndex, avgPosition, citationRate, sentiment{pos,neu,neg,unassessed}, citationQuality{primary,supporting,passing,unassessed}`, plus `brandRank{position, brands} \| null` |
| US1 | same | `getAiVisibilityMovers` | GET | `from, to, engines?` | `{ eligible: boolean, reason?, movers[{promptId, text, topic, before, after, delta}] }` |
| US1 | `serverFunctions/ai-visibility.ts` (extend) | `getAiVisibilityResults` | POST | adds `from, to, brand?: 'own'\|domain\|'any', sentiment?` | answers grouped `{date, promptId, prompt, rows[]}` |
| US1 | same (extend) | `getAiVisibilitySources` | POST | adds `period: '7d'\|'14d'\|'1m'\|'3m'\|'6m'\|'1y'\|'all', search?, sort?: 'answers'\|'source'\|'visits'\|'rating', order?: 'asc'\|'desc'` | rows `{url, domain, mentions, byEngine{}, monthlyVisits?, domainRating?}` (Visits/DR are cached values only; this read never calls DataForSEO) |
| US1 | same | `estimateAiVisibilitySourceMetrics` | GET | the `getAiVisibilitySources` filters (`limit` ignored) | `AiSourceMetricsEstimate { available, domainCount, uncachedDomainCount, costUsd, costCredits }` |
| US1 | same | `loadAiVisibilitySourceMetrics` | POST | the `getAiVisibilitySources` filters + `maxCostUsd` | `{ loadedDomainCount }`; refuses when the current estimate is higher than `maxCostUsd`; fetches DataForSEO bulk ranks + bulk traffic estimation for domains not cached in the last 30 days |
| US2 | `serverFunctions/readiness.ts` | `startReadinessAudit` | POST | `urls: string[1..25]` | `{ auditId }` or `ALLOWANCE_EXHAUSTED{limit, used, resetsAt}` |
| US2 | same | `getReadinessOverview` | GET | — | `{ usage{used,limit,resetsAt}, lastAudit, passRate, mostMissingCheck, avgReadingAge, recommendedReadingAge }` |
| US2 | same | `getReadinessAudit` | GET | `auditId` | `{ audit, results[{url, status, checks{check: outcome}, readingAge, questionRatio, passed, applicable, fixes[]}] }` |
| US2 | same | `listReadinessAudits` | GET | — | history rows |
| US3 | `serverFunctions/schema.ts` | `startSchemaCheck` | POST | `mode, url` | `{ checkId }` |
| US3 | same | `getSchemaOverview` | GET | `result?, type?, groupBySite?` | `{ recommendations[], history[] }` |
| US3 | same | `generateSchemaMarkup` | POST | `recommendationId` | `{ markup, instructions[] }` (stage → `deploy`) |
| US3 | same | `markSchemaDeployed` | POST | `recommendationId` | stage → `recheck`, enqueues re-check |
| US3 | same | `dismissSchemaRecommendation` | POST | `recommendationId` | — |
| US3/US6 | `serverFunctions/projectProfile.ts` | `getProjectProfile` / `updateProjectProfile` | GET/POST | typed profile fields + `sameAs[]` | profile |
| US4 | `serverFunctions/promptIntelligence.ts` | `getPromptIntelligence` | GET | `from, to, engines?, tag?, priority?, health?, archived?` | `{ summary{priority, health, fit, count, awaiting}, funnel{topic: {stage: n}}, leastCoveredStage, prompts[] }` |
| US4 | same | `overridePromptClassification` | POST | `promptId, priority?, funnelStage?` | classification |
| US4 | same | `bulkPromptAction` | POST | `promptIds[], action: 'archive'\|'restore'\|'delete'` | counts; `delete` only for archived prompts |
| US5 | `serverFunctions/brandAnalysis.ts` | `estimateBrandAnalysis` / `startBrandAnalysis` | GET/POST | `from?, to?` | `{ estimatedCredits, estimatedSeconds }` / `{ runId }` |
| US5 | same | `getBrandAnalysis` | GET | `runId?` (default latest) | `{ runs[], sentimentTrend[], gapsBySeverity[], counts, topics[], statements[] }` |
| US5 | same | `getBrandGapEvidence` | GET | `topicId` | answers |
| US5 | same | `createRecommendationFromGap` | POST | `topicId` | recommendation |
| US6 | `serverFunctions/knowledge.ts` | `listKnowledge` | GET | `base: 'project'\|'shared'\|'all'\|'trash', catalogId?, q?` | tree + rows with `chars, coverage, updatedAt` |
| US6 | same | `createCatalog` / `renameCatalog` / `moveCatalog` / `deleteItems` / `restoreItems` | POST | ids, `targetBase`, name | — (`CONFLICT` on name clash) |
| US6 | same | `createCatalogsFromTopics` | POST | — | created catalogs |
| US6 | same | `uploadKnowledgeDocument` | POST (FormData) | `catalogId, file` (≤10 MB; pdf/docx/txt/md/html) | `{ documentId }` |
| US6 | same | `addKnowledgeText` / `addKnowledgeUrl` | POST | `catalogId, name, text` / `catalogId, url` | `{ documentId }` |
| US7 | `serverFunctions/content.ts` | `getContentOverview` | GET | `from, to, recType?, libraryStatus?, indexState?, q?` | `{ chart[{month, written, published, indexed}], indexationRate, recommendations[], library[] }` |
| US7 | same | `createContentItem` | POST | `origin, promptId?, title?, sourceText?, sourceUrl?` | `{ itemId, proposedPrompt? }` |
| US7 | same | `saveContentStep` | POST | `itemId, step: 'knowledge'\|'style'\|'brief', documentIds?, style?, briefMarkdown?` | item |
| US7 | same | `generateArticle` | POST | `itemId` | `{ queued: true }` |
| US7 | same | `saveContentVersion` / `updateContentStatus` | POST | `itemId, bodyMarkdown` / `itemId, status, publicationUrl?` | item |
| US7 | same | `requestIndexing` | POST | `itemIds[]` | `{ submitted, skipped[], errors[] }` |
| US7 | same | `getContentItem` | GET | `itemId` | item (latest version, brief, sources, coverage, change list, readiness before/after, estimatedCredits) |
| US7 | same | `createContentItemFromUpload` | POST (FormData) | `file` (pdf/docx/txt/md/html, ≤ 50,000 chars of text) | `{ itemId }` |
| US8 | `serverFunctions/traffic.ts` | `getTrafficSetup` / `connectTrafficSite` / `rotateTrafficToken` / `disconnectTrafficSite` | GET/POST | `method` | `{ token? (once), hint, snippets{} }` |
| US8 | same | `getTrafficOverview` / `getAiTraffic` / `getSeoCrawlerTraffic` / `getTrafficLogs` | GET | `from, to, bots?, statusClass?, cursor?` | see FR-082..086 |
| US8 | same | `syncTrafficSitemap` | POST | `projectId, sitemapUrl?` | `{ urls, syncedAt }` |
| US8 | same | `getSitemapCoverage` | GET | `status?, bot?, period?, q?` | rows `{path, source, lastmod, lastVisit, lastBot, status}` |
| US8 | same | `removeTrafficSitemap` | POST | `projectId` | `{ removed: true }` |
| US9 | `serverFunctions/aiAds.ts` | `getAiAds` | GET | `engine, from, to` | `{ collected: boolean, monetized{n, total}, advertisers, creatives{n, delta}, newAdvertisers, insights[], placements[] }` |
| US9 | `serverFunctions/ai-visibility.ts` (extend tracker patch) | `trackAds` flag | POST | `trackAds: boolean` | tracker |

Every list response is plain rows that the client exports through `ExportMenu` (FR-004).
