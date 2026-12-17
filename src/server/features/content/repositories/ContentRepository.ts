/* eslint-disable max-lines -- one repository object for the content studio: items, versions, sources and recommendations share its private helpers */
import {
  type AnyColumn,
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  min,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { chunk, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  aiObservations,
  aiPrompts,
  aiRuns,
  aiSources,
  aiTrackers,
  contentItems,
  contentItemSources,
  contentItemSynonyms,
  contentRecommendations,
  contentVersionChanges,
  contentTopicKeywords,
  contentVersions,
  keywordMetrics,
  savedKeywords,
  user,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type { ErrorCode } from "@/shared/error-codes";
import type {
  ContentChangeView,
  ContentGenerationStatus,
  ContentItemOrigin,
  ContentItemStatus,
  ContentIndexState,
  ContentRecommendationSource,
  ContentRecommendationType,
  ContentRecommendationView,
  ContentRevisionStatus,
  ContentScore,
  ContentVersionKind,
  ContentVersionView,
} from "@/types/schemas/content";
import type { ReadinessCheck } from "@/types/schemas/readiness";

type ItemRow = typeof contentItems.$inferSelect;
type SeoPatch = Partial<
  Pick<
    ItemRow,
    | "focusKeyphrase"
    | "seoTitle"
    | "metaDescription"
    | "slug"
    | "cornerstone"
    | "noindex"
    | "canonicalUrl"
  >
>;
type ItemPatch = Partial<
  Pick<
    ItemRow,
    | "title"
    | "promptId"
    | "proposedPrompt"
    | "style"
    | "status"
    | "publicationUrl"
    | "publishedAt"
    | "indexState"
    | "indexCheckedAt"
    | "generationStatus"
    | "focusKeyphrase"
    | "seoTitle"
    | "metaDescription"
    | "slug"
    | "topicId"
  >
>;

export type RecommendationCandidate = {
  type: ContentRecommendationType;
  source: ContentRecommendationSource;
  promptId: string | null;
  contentItemId: string | null;
  url: string | null;
  reasonKey: string;
  priority: number;
  dedupeKey: string;
};

// D1 caps bound parameters at ~100 per statement, so id lists and multi-row
// inserts are split. Row chunks are sized to the column count of the table.
const IDS_PER_STATEMENT = 90;
const CHANGES_PER_INSERT = 12;
const SOURCES_PER_INSERT = 15;
const RECOMMENDATIONS_PER_INSERT = 7;
const URLS_PER_COUNT_QUERY = 10;

// A sibling of a URL the AI engines may have cited: with and without a
// trailing slash and `www.`, on http and https.
function urlVariants(url: string): string[] {
  const core = url.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const bare = core.replace(/\/$/, "");
  const variants: string[] = [];
  for (const scheme of ["https://", "http://"])
    for (const www of ["", "www."])
      for (const path of [bare, `${bare}/`])
        variants.push(`${scheme}${www}${path}`);
  return variants;
}

async function itemExists(projectId: string, itemId: string) {
  const [row] = await db
    .select({ id: contentItems.id })
    .from(contentItems)
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    )
    .limit(1);
  return !!row;
}

const itemWithPrompt = {
  ...getTableColumns(contentItems),
  prompt: aiPrompts.text,
};

async function createItem(
  item: typeof contentItems.$inferInsert,
  sourceImport?: {
    id: string;
    bodyMarkdown: string;
    createdBy: string;
    createdAt: string;
  },
): Promise<void> {
  await runBatch((tx) => [
    tx.insert(contentItems).values(item),
    ...(sourceImport
      ? [
          tx.insert(contentVersions).values({
            ...sourceImport,
            itemId: item.id,
            kind: "source_import",
          }),
        ]
      : []),
  ]);
}

/** Its versions, sources and recommendations cascade. */
async function deleteItem(projectId: string, itemId: string): Promise<void> {
  await db
    .delete(contentItems)
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    );
}

async function getItem(projectId: string, itemId: string) {
  const [row] = await db
    .select(itemWithPrompt)
    .from(contentItems)
    .leftJoin(aiPrompts, eq(aiPrompts.id, contentItems.promptId))
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    )
    .limit(1);
  return row ?? null;
}

async function listItems(
  projectId: string,
  f: {
    status?: ContentItemStatus;
    indexState?: ContentIndexState;
    q?: string;
    needsWork?: boolean;
  },
) {
  return db
    .select({ ...itemWithPrompt, authorName: user.name })
    .from(contentItems)
    .leftJoin(aiPrompts, eq(aiPrompts.id, contentItems.promptId))
    .leftJoin(user, eq(user.id, contentItems.authorId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        f.status ? eq(contentItems.status, f.status) : undefined,
        f.indexState ? eq(contentItems.indexState, f.indexState) : undefined,
        f.q
          ? sql`lower(${contentItems.title}) like ${`%${f.q.toLowerCase()}%`}`
          : undefined,
        f.needsWork
          ? or(
              inArray(contentItems.seoScore, ["orange", "red"]),
              inArray(contentItems.readabilityScore, ["orange", "red"]),
            )
          : undefined,
      ),
    )
    .orderBy(desc(contentItems.updatedAt), desc(contentItems.id));
}

async function listItemsByIds(
  projectId: string,
  ids: string[],
): Promise<ItemRow[]> {
  const rows: ItemRow[] = [];
  for (const part of chunk(ids, IDS_PER_STATEMENT)) {
    rows.push(
      ...(await db
        .select()
        .from(contentItems)
        .where(
          and(
            eq(contentItems.projectId, projectId),
            inArray(contentItems.id, part),
          ),
        )),
    );
  }
  return rows;
}

async function updateItem(
  projectId: string,
  itemId: string,
  patch: ItemPatch,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(contentItems)
    .set({ ...patch, updatedAt: now })
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    )
    .returning({ id: contentItems.id });
  return rows.length > 0;
}

/** Writes the SEO fields and, when given, replaces the synonyms; false when the item is not in the project. */
async function saveSeo(
  projectId: string,
  itemId: string,
  fields: SeoPatch,
  synonyms: string[] | undefined,
  now: string,
): Promise<boolean> {
  if (!(await itemExists(projectId, itemId))) return false;
  await runBatch((tx) => [
    tx
      .update(contentItems)
      .set({ ...fields, updatedAt: now })
      .where(
        and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
      ),
    ...(synonyms === undefined
      ? []
      : [
          tx
            .delete(contentItemSynonyms)
            .where(eq(contentItemSynonyms.itemId, itemId)),
          ...(synonyms.length > 0
            ? [
                tx.insert(contentItemSynonyms).values(
                  synonyms.map((phrase, position) => ({
                    itemId,
                    position,
                    phrase,
                  })),
                ),
              ]
            : []),
        ]),
  ]);
  return true;
}

async function listSynonyms(
  projectId: string,
  itemId: string,
): Promise<string[]> {
  const rows = await db
    .select({ phrase: contentItemSynonyms.phrase })
    .from(contentItemSynonyms)
    .innerJoin(contentItems, eq(contentItems.id, contentItemSynonyms.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItemSynonyms.itemId, itemId),
      ),
    )
    .orderBy(asc(contentItemSynonyms.position));
  return rows.map((r) => r.phrase);
}

async function listSameKeyphrase(
  projectId: string,
  keyphrase: string,
  excludeItemId?: string,
): Promise<{ itemId: string; title: string }[]> {
  return db
    .select({ itemId: contentItems.id, title: contentItems.title })
    .from(contentItems)
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItems.focusKeyphrase, keyphrase),
        excludeItemId ? ne(contentItems.id, excludeItemId) : undefined,
      ),
    )
    .orderBy(desc(contentItems.updatedAt), asc(contentItems.id))
    .limit(20);
}

/** Does not touch updatedAt: scoring is not an edit. */
async function saveScores(
  projectId: string,
  itemId: string,
  s: {
    seoScore: ContentScore;
    readabilityScore: ContentScore;
    scoredVersionId: string;
  },
): Promise<void> {
  await db
    .update(contentItems)
    .set(s)
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    );
}

const KEYWORD_CANDIDATES = 300;

/** Project keywords (topic and saved) with search volume in the project's market; volume desc, nulls last, at most 300. */
async function listKeywordCandidates(
  projectId: string,
  market: { locationCode: number; languageCode: string },
): Promise<{ keyword: string; searchVolume: number | null }[]> {
  const nullsLast = sql`CASE WHEN ${keywordMetrics.searchVolume} IS NULL THEN 1 ELSE 0 END`;
  const metricsOn = (keyword: AnyColumn) =>
    and(
      eq(keywordMetrics.projectId, projectId),
      eq(keywordMetrics.keyword, keyword),
      eq(keywordMetrics.locationCode, market.locationCode),
      eq(keywordMetrics.languageCode, market.languageCode),
    );
  const topicRows = await db
    .select({
      keyword: contentTopicKeywords.keyword,
      searchVolume: keywordMetrics.searchVolume,
    })
    .from(contentTopicKeywords)
    .leftJoin(keywordMetrics, metricsOn(contentTopicKeywords.keyword))
    .where(
      and(
        eq(contentTopicKeywords.projectId, projectId),
        isNotNull(contentTopicKeywords.topicId),
      ),
    )
    .orderBy(
      nullsLast,
      desc(keywordMetrics.searchVolume),
      asc(contentTopicKeywords.keyword),
    )
    .limit(KEYWORD_CANDIDATES);
  const savedRows = await db
    .select({
      keyword: savedKeywords.keyword,
      searchVolume: keywordMetrics.searchVolume,
    })
    .from(savedKeywords)
    .leftJoin(keywordMetrics, metricsOn(savedKeywords.keyword))
    .where(eq(savedKeywords.projectId, projectId))
    .orderBy(
      nullsLast,
      desc(keywordMetrics.searchVolume),
      asc(savedKeywords.keyword),
    )
    .limit(KEYWORD_CANDIDATES);

  const byKeyword = new Map<string, (typeof topicRows)[number]>();
  for (const row of [...topicRows, ...savedRows]) {
    const key = row.keyword.toLocaleLowerCase();
    const seen = byKeyword.get(key);
    if (!seen || (row.searchVolume ?? -1) > (seen.searchVolume ?? -1))
      byKeyword.set(key, row);
  }
  return sortBy(
    [...byKeyword.values()],
    (r) => (r.searchVolume === null ? 1 : 0),
    [(r) => r.searchVolume ?? 0, "desc"],
    (r) => r.keyword,
  ).slice(0, KEYWORD_CANDIDATES);
}

async function getPromptText(
  projectId: string,
  promptId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ text: aiPrompts.text })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(
      and(
        eq(aiPrompts.id, promptId),
        eq(aiTrackers.projectId, projectId),
        eq(aiPrompts.archived, false),
      ),
    )
    .limit(1);
  return row?.text ?? null;
}

async function hasItemForPrompt(
  projectId: string,
  promptId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: contentItems.id })
    .from(contentItems)
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItems.promptId, promptId),
      ),
    )
    .limit(1);
  return !!row;
}

/** Atomically queues a generation unless one is already in flight. */
async function claimGeneration(
  projectId: string,
  itemId: string,
  generationId: string,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(contentItems)
    .set({
      generationStatus: "queued",
      generationError: null,
      generationId,
      updatedAt: now,
    })
    .where(
      and(
        eq(contentItems.id, itemId),
        eq(contentItems.projectId, projectId),
        sql`(${contentItems.generationStatus} IS NULL OR ${contentItems.generationStatus} = 'failed')`,
      ),
    )
    .returning({ id: contentItems.id });
  return rows.length > 0;
}

/** Fails a generation that is still queued or running under this instance id; false when another caller already did. */
async function failStaleGeneration(
  projectId: string,
  itemId: string,
  generationId: string | null,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(contentItems)
    .set({
      generationStatus: "failed",
      generationError: "INTERNAL_ERROR",
      updatedAt: now,
    })
    .where(
      and(
        eq(contentItems.id, itemId),
        eq(contentItems.projectId, projectId),
        generationId === null
          ? isNull(contentItems.generationId)
          : eq(contentItems.generationId, generationId),
        inArray(contentItems.generationStatus, ["queued", "running"]),
      ),
    )
    .returning({ id: contentItems.id });
  return rows.length > 0;
}

async function markGenerationRunning(
  projectId: string,
  itemId: string,
  now: string,
): Promise<{ origin: ContentItemOrigin } | null> {
  const [row] = await db
    .update(contentItems)
    .set({ generationStatus: "running", updatedAt: now })
    .where(
      and(
        eq(contentItems.id, itemId),
        eq(contentItems.projectId, projectId),
        inArray(contentItems.generationStatus, ["queued", "running"]),
      ),
    )
    .returning({ origin: contentItems.origin });
  return row ?? null;
}

async function setGenerationStatus(
  projectId: string,
  itemId: string,
  status: ContentGenerationStatus | null,
  now: string,
  error: ErrorCode | null,
): Promise<void> {
  await db
    .update(contentItems)
    .set({ generationStatus: status, generationError: error, updatedAt: now })
    .where(
      and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
    );
}

/** Returns the new version id, or null when the item is not in the project. */
async function addVersion(
  projectId: string,
  itemId: string,
  v: { kind: ContentVersionKind; bodyMarkdown: string; createdBy: string },
): Promise<string | null> {
  if (!(await itemExists(projectId, itemId))) return null;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await runBatch((tx) => [
    tx.insert(contentVersions).values({ ...v, id, itemId, createdAt: now }),
    tx
      .update(contentItems)
      .set({ updatedAt: now })
      .where(
        and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
      ),
  ]);
  return id;
}

/**
 * Saves the model's draft as `generated` and, when the revision round's text
 * was used, that text as `revised` one millisecond later, so it is current.
 */
async function saveGeneratedVersion(
  projectId: string,
  itemId: string,
  v: {
    bodyMarkdown: string;
    createdBy: string;
    changes: {
      check: ReadinessCheck | null;
      summary: string;
      beforeText: string | null;
      afterText: string | null;
    }[];
    revision: {
      status: ContentRevisionStatus;
      redBefore: number;
      redAfter: number | null;
      bodyMarkdown: string | null;
    } | null;
  },
  now: string,
): Promise<void> {
  if (!(await itemExists(projectId, itemId)))
    throw new AppError("NOT_FOUND", "Content item not found.");
  const versionId = crypto.randomUUID();
  const revisedMarkdown = v.revision?.bodyMarkdown;
  await runBatch((tx) => [
    tx.insert(contentVersions).values({
      id: versionId,
      itemId,
      kind: "generated",
      bodyMarkdown: v.bodyMarkdown,
      createdBy: v.createdBy,
      createdAt: now,
    }),
    ...(revisedMarkdown
      ? [
          tx.insert(contentVersions).values({
            id: crypto.randomUUID(),
            itemId,
            kind: "revised",
            bodyMarkdown: revisedMarkdown,
            createdBy: v.createdBy,
            createdAt: new Date(Date.parse(now) + 1).toISOString(),
          }),
        ]
      : []),
    ...chunk(v.changes, CHANGES_PER_INSERT).map((part, partIndex) =>
      tx.insert(contentVersionChanges).values(
        part.map((c, i) => ({
          ...c,
          id: crypto.randomUUID(),
          versionId,
          position: partIndex * CHANGES_PER_INSERT + i,
        })),
      ),
    ),
    tx
      .update(contentItems)
      .set({
        generationStatus: null,
        updatedAt: now,
        status: sql`CASE WHEN ${contentItems.status} IN ('brief', 'draft', 'ready') THEN 'draft' ELSE ${contentItems.status} END`,
        revisionStatus: v.revision?.status ?? null,
        revisionRedBefore: v.revision?.redBefore ?? null,
        revisionRedAfter: v.revision?.redAfter ?? null,
      })
      .where(
        and(eq(contentItems.id, itemId), eq(contentItems.projectId, projectId)),
      ),
  ]);
}

async function latestVersion(
  projectId: string,
  itemId: string,
  kinds: readonly ContentVersionKind[],
): Promise<ContentVersionView | null> {
  const [row] = await db
    .select({
      id: contentVersions.id,
      kind: contentVersions.kind,
      bodyMarkdown: contentVersions.bodyMarkdown,
      createdBy: contentVersions.createdBy,
      createdAt: contentVersions.createdAt,
    })
    .from(contentVersions)
    .innerJoin(contentItems, eq(contentItems.id, contentVersions.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentVersions.itemId, itemId),
        inArray(contentVersions.kind, [...kinds]),
      ),
    )
    .orderBy(desc(contentVersions.createdAt), desc(contentVersions.id))
    .limit(1);
  return row ?? null;
}

async function getVersion(
  projectId: string,
  itemId: string,
  versionId: string,
): Promise<ContentVersionView | null> {
  const [row] = await db
    .select({
      id: contentVersions.id,
      kind: contentVersions.kind,
      bodyMarkdown: contentVersions.bodyMarkdown,
      createdBy: contentVersions.createdBy,
      createdAt: contentVersions.createdAt,
    })
    .from(contentVersions)
    .innerJoin(contentItems, eq(contentItems.id, contentVersions.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentVersions.itemId, itemId),
        eq(contentVersions.id, versionId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function listVersions(projectId: string, itemId: string) {
  return db
    .select({
      id: contentVersions.id,
      kind: contentVersions.kind,
      createdBy: contentVersions.createdBy,
      createdAt: contentVersions.createdAt,
    })
    .from(contentVersions)
    .innerJoin(contentItems, eq(contentItems.id, contentVersions.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentVersions.itemId, itemId),
      ),
    )
    .orderBy(desc(contentVersions.createdAt), desc(contentVersions.id));
}

async function listChanges(
  projectId: string,
  versionId: string,
): Promise<ContentChangeView[]> {
  return db
    .select({
      id: contentVersionChanges.id,
      position: contentVersionChanges.position,
      check: contentVersionChanges.check,
      summary: contentVersionChanges.summary,
      beforeText: contentVersionChanges.beforeText,
      afterText: contentVersionChanges.afterText,
    })
    .from(contentVersionChanges)
    .innerJoin(
      contentVersions,
      eq(contentVersions.id, contentVersionChanges.versionId),
    )
    .innerJoin(contentItems, eq(contentItems.id, contentVersions.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentVersionChanges.versionId, versionId),
      ),
    )
    .orderBy(asc(contentVersionChanges.position));
}

async function replaceSources(
  projectId: string,
  itemId: string,
  rows: { documentId: string | null; title: string; excerpt: string }[],
): Promise<void> {
  if (!(await itemExists(projectId, itemId)))
    throw new AppError("NOT_FOUND", "Content item not found.");
  await runBatch((tx) => [
    tx.delete(contentItemSources).where(eq(contentItemSources.itemId, itemId)),
    ...chunk(rows, SOURCES_PER_INSERT).map((part) =>
      tx
        .insert(contentItemSources)
        .values(part.map((r) => ({ ...r, id: crypto.randomUUID(), itemId }))),
    ),
  ]);
}

async function listSources(projectId: string, itemId: string) {
  return db
    .select({
      id: contentItemSources.id,
      documentId: contentItemSources.documentId,
      title: contentItemSources.title,
      excerpt: contentItemSources.excerpt,
    })
    .from(contentItemSources)
    .innerJoin(contentItems, eq(contentItems.id, contentItemSources.itemId))
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItemSources.itemId, itemId),
      ),
    );
}

async function listRecommendations(
  projectId: string,
  f: { type?: ContentRecommendationType },
): Promise<ContentRecommendationView[]> {
  return db
    .select({
      id: contentRecommendations.id,
      type: contentRecommendations.type,
      source: contentRecommendations.source,
      reasonKey: contentRecommendations.reasonKey,
      priority: contentRecommendations.priority,
      promptId: contentRecommendations.promptId,
      prompt: aiPrompts.text,
      contentItemId: contentRecommendations.contentItemId,
      itemTitle: contentItems.title,
      url: contentRecommendations.url,
      createdAt: contentRecommendations.createdAt,
    })
    .from(contentRecommendations)
    .leftJoin(aiPrompts, eq(aiPrompts.id, contentRecommendations.promptId))
    .leftJoin(
      contentItems,
      eq(contentItems.id, contentRecommendations.contentItemId),
    )
    .where(
      and(
        eq(contentRecommendations.projectId, projectId),
        eq(contentRecommendations.status, "open"),
        f.type ? eq(contentRecommendations.type, f.type) : undefined,
      ),
    )
    .orderBy(
      desc(contentRecommendations.priority),
      asc(contentRecommendations.createdAt),
      asc(contentRecommendations.id),
    );
}

/** Closes an open recommendation as a person; false when it is not open. */
async function closeRecommendation(
  projectId: string,
  recommendationId: string,
  status: "done" | "dismissed",
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(contentRecommendations)
    .set({ status, closedByUser: true, updatedAt: now })
    .where(
      and(
        eq(contentRecommendations.id, recommendationId),
        eq(contentRecommendations.projectId, projectId),
        eq(contentRecommendations.status, "open"),
      ),
    )
    .returning({ id: contentRecommendations.id });
  return rows.length > 0;
}

/**
 * Writes the candidate set: new keys are inserted, known keys are refreshed
 * (a dismissed row or one a person closed keeps its status, a brand-gap row
 * keeps its source and reason), rows that are no longer candidates are closed
 * and handed back to the refresh (`closed_by_user` cleared, so they reopen if
 * the problem returns), and a write row is closed once its prompt has an item.
 */
async function upsertRecommendations(
  projectId: string,
  rows: RecommendationCandidate[],
  now: string,
): Promise<void> {
  const keys = new Set(rows.map((r) => r.dedupeKey));
  const notDone = or(
    ne(contentRecommendations.status, "done"),
    eq(contentRecommendations.closedByUser, true),
  );
  const open = await db
    .select({
      id: contentRecommendations.id,
      dedupeKey: contentRecommendations.dedupeKey,
      source: contentRecommendations.source,
    })
    .from(contentRecommendations)
    .where(and(eq(contentRecommendations.projectId, projectId), notDone));
  // Gap rows are on-demand, not candidates, so a refresh never closes them.
  const staleIds = open
    .filter((r) => r.source !== "brand_gap" && !keys.has(r.dedupeKey))
    .map((r) => r.id);

  await runBatch((tx) => [
    ...chunk(rows, RECOMMENDATIONS_PER_INSERT).map((part) =>
      tx
        .insert(contentRecommendations)
        .values(
          part.map((r) => ({
            ...r,
            id: crypto.randomUUID(),
            projectId,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [
            contentRecommendations.projectId,
            contentRecommendations.dedupeKey,
          ],
          set: {
            priority: sql`excluded.priority`,
            url: sql`excluded.url`,
            contentItemId: sql`excluded.content_item_id`,
            promptId: sql`excluded.prompt_id`,
            updatedAt: now,
            status: sql`CASE WHEN ${contentRecommendations.status} = 'dismissed' OR ${contentRecommendations.closedByUser} THEN ${contentRecommendations.status} ELSE 'open' END`,
            source: sql`CASE WHEN ${contentRecommendations.source} = 'brand_gap' THEN ${contentRecommendations.source} ELSE excluded.source END`,
            reasonKey: sql`CASE WHEN ${contentRecommendations.source} = 'brand_gap' THEN ${contentRecommendations.reasonKey} ELSE excluded.reason_key END`,
          },
        }),
    ),
    ...chunk(staleIds, IDS_PER_STATEMENT).map((part) =>
      tx
        .update(contentRecommendations)
        .set({ status: "done", closedByUser: false, updatedAt: now })
        .where(
          and(
            eq(contentRecommendations.projectId, projectId),
            inArray(contentRecommendations.id, part),
          ),
        ),
    ),
    tx
      .update(contentRecommendations)
      .set({ status: "done", closedByUser: false, updatedAt: now })
      .where(
        and(
          eq(contentRecommendations.projectId, projectId),
          eq(contentRecommendations.type, "write"),
          notDone,
          inArray(
            contentRecommendations.promptId,
            tx
              .select({ promptId: contentItems.promptId })
              .from(contentItems)
              .where(
                and(
                  eq(contentItems.projectId, projectId),
                  isNotNull(contentItems.promptId),
                ),
              ),
          ),
        ),
      ),
  ]);
}

/** Inserts or promotes the shared `write:<promptId>` row as a brand gap. */
async function upsertGapRecommendation(
  projectId: string,
  row: RecommendationCandidate,
  now: string,
): Promise<string | null> {
  const [saved] = await db
    .insert(contentRecommendations)
    .values({
      ...row,
      id: crypto.randomUUID(),
      projectId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        contentRecommendations.projectId,
        contentRecommendations.dedupeKey,
      ],
      set: {
        source: "brand_gap",
        reasonKey: "brand_gap",
        priority: row.priority,
        updatedAt: now,
        status: "open",
      },
      // A row a person dismissed or closed stays closed until reopened in Actions.
      setWhere: and(
        ne(contentRecommendations.status, "dismissed"),
        eq(contentRecommendations.closedByUser, false),
      ),
    })
    .returning({ id: contentRecommendations.id });
  return saved?.id ?? null;
}

async function listForRules(projectId: string) {
  return db
    .select({
      id: contentItems.id,
      promptId: contentItems.promptId,
      revisesItemId: contentItems.revisesItemId,
      status: contentItems.status,
      publicationUrl: contentItems.publicationUrl,
      publishedAt: contentItems.publishedAt,
      indexState: contentItems.indexState,
      indexCheckedAt: contentItems.indexCheckedAt,
      updatedAt: contentItems.updatedAt,
    })
    .from(contentItems)
    .where(eq(contentItems.projectId, projectId));
}

async function promoteTracked(
  projectId: string,
  itemIds: string[],
  now: string,
): Promise<void> {
  for (const part of chunk(itemIds, IDS_PER_STATEMENT)) {
    await db
      .update(contentItems)
      .set({ status: "tracked", updatedAt: now })
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.status, "published"),
          inArray(contentItems.id, part),
        ),
      );
  }
}

/** One AI-source row is one citation; keys of the result are the input URLs. */
async function citationCounts(
  projectId: string,
  urls: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const originals = new Map<string, string[]>();
  for (const url of urls) {
    counts.set(url, 0);
    for (const variant of urlVariants(url))
      originals.set(variant, [...(originals.get(variant) ?? []), url]);
  }
  for (const part of chunk(urls, URLS_PER_COUNT_QUERY)) {
    const rows = await db
      .select({ url: aiSources.url, n: sql<number>`count(*)` })
      .from(aiSources)
      .innerJoin(aiObservations, eq(aiObservations.id, aiSources.observationId))
      .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
      .where(
        and(
          eq(aiRuns.projectId, projectId),
          inArray(aiSources.url, part.flatMap(urlVariants)),
        ),
      )
      .groupBy(aiSources.url);
    for (const row of rows)
      for (const original of originals.get(row.url) ?? [])
        counts.set(original, (counts.get(original) ?? 0) + Number(row.n));
  }
  return counts;
}

/** Every month from `from` to `to` (YYYY-MM-DD), empty months as zeros. */
async function monthlyCounts(projectId: string, from: string, to: string) {
  const firstGenerated = db
    .select({
      itemId: contentVersions.itemId,
      firstGeneratedAt: min(contentVersions.createdAt).as("first_generated_at"),
    })
    .from(contentVersions)
    .where(eq(contentVersions.kind, "generated"))
    .groupBy(contentVersions.itemId)
    .as("first_generated");
  const rows = await db
    .select({
      publishedAt: contentItems.publishedAt,
      indexState: contentItems.indexState,
      indexCheckedAt: contentItems.indexCheckedAt,
      firstGeneratedAt: firstGenerated.firstGeneratedAt,
    })
    .from(contentItems)
    .leftJoin(firstGenerated, eq(firstGenerated.itemId, contentItems.id))
    .where(eq(contentItems.projectId, projectId));

  const buckets = new Map<
    string,
    { month: string; written: number; published: number; indexed: number }
  >();
  const [fromYear, fromMonth] = from.slice(0, 7).split("-").map(Number);
  const last = to.slice(0, 7);
  for (let y = fromYear, m = fromMonth; ; m++) {
    if (m > 12) {
      y++;
      m = 1;
    }
    const month = `${y}-${String(m).padStart(2, "0")}`;
    if (month > last) break;
    buckets.set(month, { month, written: 0, published: 0, indexed: 0 });
  }
  const bump = (
    iso: string | null,
    key: "written" | "published" | "indexed",
  ) => {
    const bucket = iso ? buckets.get(iso.slice(0, 7)) : undefined;
    if (bucket) bucket[key]++;
  };
  for (const r of rows) {
    bump(r.firstGeneratedAt, "written");
    bump(r.publishedAt, "published");
    if (r.indexState === "indexed") bump(r.indexCheckedAt, "indexed");
  }
  return [...buckets.values()];
}

export const ContentRepository = {
  createItem,
  deleteItem,
  getItem,
  listItems,
  listItemsByIds,
  updateItem,
  saveSeo,
  listSynonyms,
  listSameKeyphrase,
  saveScores,
  listKeywordCandidates,
  getPromptText,
  hasItemForPrompt,
  claimGeneration,
  failStaleGeneration,
  markGenerationRunning,
  setGenerationStatus,
  addVersion,
  saveGeneratedVersion,
  latestVersion,
  getVersion,
  listVersions,
  listChanges,
  replaceSources,
  listSources,
  listRecommendations,
  closeRecommendation,
  upsertRecommendations,
  upsertGapRecommendation,
  listForRules,
  promoteTracked,
  citationCounts,
  monthlyCounts,
};
