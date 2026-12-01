/* eslint-disable max-lines -- one repository object for the knowledge base: catalogs, documents, trash and the character guard share its private helpers */
import {
  and,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { runBatch } from "@/db/runBatch";
import {
  aiPrompts,
  aiTrackers,
  knowledgeCatalogs,
  knowledgeDocumentMaterials,
  knowledgeDocuments,
  knowledgeDocumentTexts,
  knowledgeUsage,
  projects,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import type { KnowledgeMaterial } from "@/types/schemas/knowledge";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];
type Scope = { organizationId: string; projectId: string };
type CatalogRow = typeof knowledgeCatalogs.$inferSelect;
type CatalogInsert = typeof knowledgeCatalogs.$inferInsert;
type DocumentInsert = typeof knowledgeDocuments.$inferInsert;

// D1 caps bound parameters at ~100 per statement, so id lists are split.
const IDS_PER_STATEMENT = 90;

const CATALOG_NAME_TAKEN = "A catalog with this name already exists here.";

// The org's shared catalogs plus the ones of the current project.
const visible = (s: Scope) =>
  and(
    eq(knowledgeCatalogs.organizationId, s.organizationId),
    or(
      eq(knowledgeCatalogs.projectId, s.projectId),
      isNull(knowledgeCatalogs.projectId),
    ),
  );

/**
 * Adds `n` characters to the org's usage. Over the limit the CASE yields NULL,
 * the NOT NULL column fails the statement, and the whole batch aborts on both
 * D1 and Postgres. It must be the first statement of its batch so nothing runs
 * before it where the batch is not transactional (the test DB). The caller
 * rejects `n > limit` up front, so the insert branch is always within limit.
 */
function admitChars(
  tx: Tx,
  organizationId: string,
  n: number,
  limit: number | null,
  now: string,
) {
  return tx
    .insert(knowledgeUsage)
    .values({ organizationId, chars: n, updatedAt: now })
    .onConflictDoUpdate({
      target: knowledgeUsage.organizationId,
      set: {
        chars:
          limit === null
            ? sql`${knowledgeUsage.chars} + ${n}`
            : sql`CASE WHEN ${knowledgeUsage.chars} + ${n} <= ${limit} THEN ${knowledgeUsage.chars} + ${n} END`,
        updatedAt: now,
      },
    });
}

// Drizzle wraps the driver error, so check the cause chain. SQLite names the
// column in the message; Postgres reports code 23502 and names the relation.
function isCharLimitViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message.includes("NOT NULL constraint failed: knowledge_usage"))
    return true;
  if (
    "code" in error &&
    error.code === "23502" &&
    error.message.includes("knowledge_usage")
  )
    return true;
  return isCharLimitViolation(error.cause);
}

/** Subtracts the characters of the documents trashed with `stamp`. */
function releaseTrashed(
  tx: Tx,
  organizationId: string,
  stamp: string,
  now: string,
) {
  const trashed = tx
    .select({ total: sql`COALESCE(SUM(${knowledgeDocuments.charCount}), 0)` })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        eq(knowledgeDocuments.deletedAt, stamp),
      ),
    );
  return tx
    .update(knowledgeUsage)
    .set({ chars: sql`${knowledgeUsage.chars} - (${trashed})`, updatedAt: now })
    .where(eq(knowledgeUsage.organizationId, organizationId));
}

function exhausted(limit: number, used: number) {
  return new AppError(
    "ALLOWANCE_EXHAUSTED",
    `The knowledge base is limited to ${limit} characters on your plan (${used} used). Delete documents to make room.`,
    { limit: String(limit), used: String(used) },
  );
}

function conflictOnDuplicateName(error: unknown): never {
  if (isUniqueViolation(error))
    throw new AppError("CONFLICT", CATALOG_NAME_TAKEN);
  throw error;
}

async function listCatalogs(
  s: Scope,
  opts: { trashed: boolean },
): Promise<CatalogRow[]> {
  return db
    .select()
    .from(knowledgeCatalogs)
    .where(
      and(
        visible(s),
        opts.trashed
          ? isNotNull(knowledgeCatalogs.deletedAt)
          : isNull(knowledgeCatalogs.deletedAt),
      ),
    );
}

/** Documents of live catalogs, live or trashed. */
async function listDocuments(s: Scope, opts: { trashed: boolean }) {
  return db
    .select({
      ...getTableColumns(knowledgeDocuments),
      catalogName: knowledgeCatalogs.name,
      catalogProjectId: knowledgeCatalogs.projectId,
      catalogDeletedAt: knowledgeCatalogs.deletedAt,
    })
    .from(knowledgeDocuments)
    .innerJoin(
      knowledgeCatalogs,
      eq(knowledgeCatalogs.id, knowledgeDocuments.catalogId),
    )
    .where(
      and(
        visible(s),
        eq(knowledgeDocuments.organizationId, s.organizationId),
        isNull(knowledgeCatalogs.deletedAt),
        opts.trashed
          ? isNotNull(knowledgeDocuments.deletedAt)
          : isNull(knowledgeDocuments.deletedAt),
      ),
    );
}

/** Trashed documents inside trashed catalogs, for restoring them with their catalog. */
async function listDocumentsOfTrashedCatalogs(s: Scope) {
  return db
    .select({
      id: knowledgeDocuments.id,
      catalogId: knowledgeDocuments.catalogId,
      charCount: knowledgeDocuments.charCount,
      deletedAt: knowledgeDocuments.deletedAt,
    })
    .from(knowledgeDocuments)
    .innerJoin(
      knowledgeCatalogs,
      eq(knowledgeCatalogs.id, knowledgeDocuments.catalogId),
    )
    .where(
      and(
        visible(s),
        eq(knowledgeDocuments.organizationId, s.organizationId),
        isNotNull(knowledgeCatalogs.deletedAt),
        isNotNull(knowledgeDocuments.deletedAt),
      ),
    );
}

async function listMaterials(
  s: Scope,
): Promise<{ documentId: string; material: KnowledgeMaterial }[]> {
  return db
    .select({
      documentId: knowledgeDocumentMaterials.documentId,
      material: knowledgeDocumentMaterials.material,
    })
    .from(knowledgeDocumentMaterials)
    .innerJoin(
      knowledgeDocuments,
      eq(knowledgeDocuments.id, knowledgeDocumentMaterials.documentId),
    )
    .innerJoin(
      knowledgeCatalogs,
      eq(knowledgeCatalogs.id, knowledgeDocuments.catalogId),
    )
    .where(
      and(
        visible(s),
        eq(knowledgeDocuments.organizationId, s.organizationId),
        isNull(knowledgeDocuments.deletedAt),
      ),
    );
}

/** A visible catalog, live or trashed. */
async function getCatalog(
  s: Scope,
  catalogId: string,
): Promise<CatalogRow | null> {
  const [catalog] = await db
    .select()
    .from(knowledgeCatalogs)
    .where(and(visible(s), eq(knowledgeCatalogs.id, catalogId)));
  return catalog ?? null;
}

async function getUsedChars(organizationId: string): Promise<number> {
  const [usage] = await db
    .select({ chars: knowledgeUsage.chars })
    .from(knowledgeUsage)
    .where(eq(knowledgeUsage.organizationId, organizationId));
  return usage?.chars ?? 0;
}

/** Topics of the project's live AI visibility prompts. */
async function listActiveTopics(projectId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ topic: aiPrompts.topic })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(
      and(eq(aiTrackers.projectId, projectId), eq(aiPrompts.archived, false)),
    );
  return rows.map((row) => row.topic);
}

async function createCatalog(row: CatalogInsert): Promise<void> {
  await db.insert(knowledgeCatalogs).values(row).catch(conflictOnDuplicateName);
}

/** Skips any catalog whose name is already taken in its scope. */
async function createTopicCatalogs(rows: CatalogInsert[]): Promise<void> {
  if (rows.length === 0) return;
  // No conflict target, so it also covers the partial unique indexes.
  await runBatch((tx) =>
    rows.map((row) =>
      tx.insert(knowledgeCatalogs).values(row).onConflictDoNothing(),
    ),
  );
}

async function renameCatalog(
  s: Scope,
  catalogId: string,
  name: string,
  now: string,
): Promise<void> {
  const renamed = await db
    .update(knowledgeCatalogs)
    .set({ name, updatedAt: now })
    .where(
      and(
        visible(s),
        eq(knowledgeCatalogs.id, catalogId),
        isNull(knowledgeCatalogs.deletedAt),
      ),
    )
    .returning({ id: knowledgeCatalogs.id })
    .catch(conflictOnDuplicateName);
  if (renamed.length === 0)
    throw new AppError("NOT_FOUND", "Catalog not found.");
}

/** Detaches the root from its parent and moves the whole subtree to the target base. */
async function moveCatalogs(
  s: Scope,
  rootId: string,
  subtreeIds: string[],
  targetProjectId: string | null,
  now: string,
): Promise<void> {
  await runBatch((tx) => [
    tx
      .update(knowledgeCatalogs)
      .set({ parentId: null, updatedAt: now })
      .where(and(visible(s), eq(knowledgeCatalogs.id, rootId))),
    ...chunk(subtreeIds, IDS_PER_STATEMENT).map((ids) =>
      tx
        .update(knowledgeCatalogs)
        .set({ projectId: targetProjectId, updatedAt: now })
        .where(and(visible(s), inArray(knowledgeCatalogs.id, ids))),
    ),
  ]).catch(conflictOnDuplicateName);
}

/** Stores a processing document and its text, refused past the character limit. */
async function addDocument(input: {
  doc: DocumentInsert;
  content: string;
  limit: number | null;
}): Promise<void> {
  const { doc, content, limit } = input;
  try {
    await runBatch((tx) => [
      admitChars(tx, doc.organizationId, doc.charCount, limit, doc.updatedAt),
      tx.insert(knowledgeDocuments).values(doc),
      tx.insert(knowledgeDocumentTexts).values({ documentId: doc.id, content }),
    ]);
  } catch (error) {
    if (limit !== null && isCharLimitViolation(error))
      throw exhausted(limit, await getUsedChars(doc.organizationId));
    throw error;
  }
}

/**
 * Trashes the given catalogs (the full subtree) and documents, plus every
 * document inside those catalogs, then releases their characters.
 */
async function trashItems(
  organizationId: string,
  input: { catalogIds: string[]; documentIds: string[] },
  stamp: string,
): Promise<void> {
  const liveDocuments = (match: ReturnType<typeof inArray>) =>
    and(
      eq(knowledgeDocuments.organizationId, organizationId),
      match,
      isNull(knowledgeDocuments.deletedAt),
    );
  await runBatch((tx) => [
    ...chunk(input.catalogIds, IDS_PER_STATEMENT).map((ids) =>
      tx
        .update(knowledgeCatalogs)
        .set({ deletedAt: stamp, updatedAt: stamp })
        .where(
          and(
            eq(knowledgeCatalogs.organizationId, organizationId),
            inArray(knowledgeCatalogs.id, ids),
            isNull(knowledgeCatalogs.deletedAt),
          ),
        ),
    ),
    ...chunk(input.documentIds, IDS_PER_STATEMENT).map((ids) =>
      tx
        .update(knowledgeDocuments)
        .set({ deletedAt: stamp, updatedAt: stamp })
        .where(liveDocuments(inArray(knowledgeDocuments.id, ids))),
    ),
    ...chunk(input.catalogIds, IDS_PER_STATEMENT).map((ids) =>
      tx
        .update(knowledgeDocuments)
        .set({ deletedAt: stamp, updatedAt: stamp })
        .where(liveDocuments(inArray(knowledgeDocuments.catalogId, ids))),
    ),
    // After the document updates, so the stamp sum sees them.
    releaseTrashed(tx, organizationId, stamp, stamp),
  ]);
}

/** Restores trashed items, admitting `chars` back against the limit first. */
async function restoreItems(
  organizationId: string,
  input: {
    catalogIds: string[];
    documentIds: string[];
    chars: number;
    limit: number | null;
    detachParentIds: string[];
  },
  now: string,
): Promise<void> {
  const { chars, limit } = input;
  const inOrg = eq(knowledgeCatalogs.organizationId, organizationId);
  try {
    await runBatch((tx) => [
      ...(chars > 0 ? [admitChars(tx, organizationId, chars, limit, now)] : []),
      ...chunk(input.catalogIds, IDS_PER_STATEMENT).map((ids) =>
        tx
          .update(knowledgeCatalogs)
          .set({ deletedAt: null, updatedAt: now })
          .where(and(inOrg, inArray(knowledgeCatalogs.id, ids))),
      ),
      ...chunk(input.detachParentIds, IDS_PER_STATEMENT).map((ids) =>
        tx
          .update(knowledgeCatalogs)
          .set({ parentId: null, updatedAt: now })
          .where(and(inOrg, inArray(knowledgeCatalogs.id, ids))),
      ),
      ...chunk(input.documentIds, IDS_PER_STATEMENT).map((ids) =>
        tx
          .update(knowledgeDocuments)
          .set({ deletedAt: null, updatedAt: now })
          .where(
            and(
              eq(knowledgeDocuments.organizationId, organizationId),
              inArray(knowledgeDocuments.id, ids),
            ),
          ),
      ),
    ]);
  } catch (error) {
    if (limit !== null && isCharLimitViolation(error))
      throw exhausted(limit, await getUsedChars(organizationId));
    conflictOnDuplicateName(error);
  }
}

async function getDocumentForIngest(
  organizationId: string,
  documentId: string,
) {
  const [doc] = await db
    .select({
      id: knowledgeDocuments.id,
      name: knowledgeDocuments.name,
      status: knowledgeDocuments.status,
      deletedAt: knowledgeDocuments.deletedAt,
      content: knowledgeDocumentTexts.content,
    })
    .from(knowledgeDocuments)
    .innerJoin(
      knowledgeDocumentTexts,
      eq(knowledgeDocumentTexts.documentId, knowledgeDocuments.id),
    )
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        eq(knowledgeDocuments.id, documentId),
      ),
    );
  return doc ?? null;
}

/** The first `maxChars` characters of each given document's text, in the org. */
async function getTextPrefixes(
  organizationId: string,
  documentIds: string[],
  maxChars: number,
): Promise<{ documentId: string; text: string }[]> {
  if (documentIds.length === 0) return [];
  return db
    .select({
      documentId: knowledgeDocumentTexts.documentId,
      text: sql<string>`substr(${knowledgeDocumentTexts.content}, 1, CAST(${maxChars} AS INTEGER))`,
    })
    .from(knowledgeDocumentTexts)
    .innerJoin(
      knowledgeDocuments,
      eq(knowledgeDocuments.id, knowledgeDocumentTexts.documentId),
    )
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        inArray(knowledgeDocumentTexts.documentId, documentIds),
      ),
    );
}

async function completeIngest(
  documentId: string,
  materials: KnowledgeMaterial[],
  now: string,
): Promise<void> {
  await runBatch((tx) => [
    ...materials.map((material) =>
      tx
        .insert(knowledgeDocumentMaterials)
        .values({ documentId, material })
        .onConflictDoNothing(),
    ),
    tx
      .update(knowledgeDocuments)
      .set({ status: "ready", error: null, updatedAt: now })
      .where(eq(knowledgeDocuments.id, documentId)),
  ]);
}

async function failIngest(
  documentId: string,
  error: string,
  now: string,
): Promise<void> {
  await db
    .update(knowledgeDocuments)
    .set({ status: "failed", error, updatedAt: now })
    .where(eq(knowledgeDocuments.id, documentId));
}

/** Moves a failed live document back to processing; false when it is not failed. */
async function restartIngest(
  organizationId: string,
  documentId: string,
  now: string,
): Promise<boolean> {
  const restarted = await db
    .update(knowledgeDocuments)
    .set({ status: "processing", error: null, updatedAt: now })
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        eq(knowledgeDocuments.id, documentId),
        eq(knowledgeDocuments.status, "failed"),
        isNull(knowledgeDocuments.deletedAt),
      ),
    )
    .returning({ id: knowledgeDocuments.id });
  return restarted.length > 0;
}

// The ingest step times out after 2 minutes: a document still processing 15
// minutes after it last changed status (added or retried) lost its Workflow.
const STALE_INGEST_MS = 15 * 60_000;

/** Fails an org's documents whose ingest Workflow died before finishing. */
async function failStaleIngests(organizationId: string): Promise<void> {
  const now = Date.now();
  const cutoffIso = new Date(now - STALE_INGEST_MS).toISOString();
  await db
    .update(knowledgeDocuments)
    .set({
      status: "failed",
      error: "Tagging did not finish.",
      updatedAt: new Date(now).toISOString(),
    })
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        eq(knowledgeDocuments.status, "processing"),
        lt(knowledgeDocuments.updatedAt, cutoffIso),
      ),
    );
}

/** Maintenance, across every org: their characters were released at trash time. */
async function purgeTrashedBefore(cutoffIso: string): Promise<void> {
  await db
    .delete(knowledgeDocuments)
    .where(lt(knowledgeDocuments.deletedAt, cutoffIso));
  // Cascades to the catalogs' remaining documents and subcatalogs.
  await db
    .delete(knowledgeCatalogs)
    .where(lt(knowledgeCatalogs.deletedAt, cutoffIso));
}

/**
 * Releases the live characters of an archived project's catalogs before the
 * project is deleted, since the cascade does not touch knowledge_usage.
 */
async function releaseProjectChars(
  organizationId: string,
  projectId: string,
): Promise<void> {
  const projectChars = db
    .select({ total: sql`COALESCE(SUM(${knowledgeDocuments.charCount}), 0)` })
    .from(knowledgeDocuments)
    .innerJoin(
      knowledgeCatalogs,
      eq(knowledgeCatalogs.id, knowledgeDocuments.catalogId),
    )
    .where(
      and(
        eq(knowledgeDocuments.organizationId, organizationId),
        eq(knowledgeCatalogs.projectId, projectId),
        isNull(knowledgeDocuments.deletedAt),
      ),
    );
  const archivedProject = db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.organizationId, organizationId),
        isNotNull(projects.archivedAt),
      ),
    );
  await db
    .update(knowledgeUsage)
    .set({
      chars: sql`${knowledgeUsage.chars} - (${projectChars})`,
      updatedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(knowledgeUsage.organizationId, organizationId),
        exists(archivedProject),
      ),
    );
}

/** Live documents in visible catalogs, with the first `chars` characters of their text. */
async function getDocumentExcerpts(
  s: Scope,
  documentIds: string[],
  chars: number,
): Promise<{ id: string; name: string; excerpt: string }[]> {
  const pages = await Promise.all(
    chunk(documentIds, IDS_PER_STATEMENT).map((ids) =>
      db
        .select({
          id: knowledgeDocuments.id,
          name: knowledgeDocuments.name,
          excerpt: sql<string>`substr(${knowledgeDocumentTexts.content}, 1, ${chars})`,
        })
        .from(knowledgeDocuments)
        .innerJoin(
          knowledgeCatalogs,
          eq(knowledgeCatalogs.id, knowledgeDocuments.catalogId),
        )
        .innerJoin(
          knowledgeDocumentTexts,
          eq(knowledgeDocumentTexts.documentId, knowledgeDocuments.id),
        )
        .where(
          and(
            visible(s),
            eq(knowledgeDocuments.organizationId, s.organizationId),
            isNull(knowledgeCatalogs.deletedAt),
            isNull(knowledgeDocuments.deletedAt),
            inArray(knowledgeDocuments.id, ids),
          ),
        ),
    ),
  );
  return pages.flat();
}

export const KnowledgeRepository = {
  listCatalogs,
  listDocuments,
  listDocumentsOfTrashedCatalogs,
  listMaterials,
  getCatalog,
  getDocumentExcerpts,
  getUsedChars,
  listActiveTopics,
  createCatalog,
  createTopicCatalogs,
  renameCatalog,
  moveCatalogs,
  addDocument,
  trashItems,
  restoreItems,
  getDocumentForIngest,
  getTextPrefixes,
  completeIngest,
  failIngest,
  restartIngest,
  failStaleIngests,
  purgeTrashedBefore,
  releaseProjectChars,
};
