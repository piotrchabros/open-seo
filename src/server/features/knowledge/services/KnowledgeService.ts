/* eslint-disable max-lines -- one service object for the knowledge base: catalogs, documents, trash and tagging share its scope and limit helpers */
import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import {
  getPaidPlanId,
  type BillingCustomerContext,
} from "@/server/billing/subscription";
import { KnowledgeRepository } from "@/server/features/knowledge/repositories/KnowledgeRepository";
import { getTopicExcerpts } from "@/server/features/knowledge/services/knowledgeExcerpts";
import {
  baseOf,
  catalogView,
  coverageByDocument,
  documentView,
  subtreeIds,
} from "@/server/features/knowledge/services/knowledgeViews";
import { isCrawlableUrl } from "@/server/lib/audit/url-policy";
import { AppError } from "@/server/lib/errors";
import {
  capKnowledgeText,
  extractKnowledgeFile,
} from "@/server/lib/knowledge/extractText";
import { getOpenRouterAccess } from "@/server/lib/openrouter";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { readPages } from "@/server/lib/scrape";
import { startGrowthJob } from "@/server/workflows/growthJobs";
import { limitFor } from "@/shared/growth-limits";
import {
  KNOWLEDGE_MAX_DOCUMENT_CHARS,
  type KnowledgeBase,
  type KnowledgeDocumentView,
  type KnowledgeListBase,
  type KnowledgeListResult,
} from "@/types/schemas/knowledge";

type Scope = { organizationId: string; projectId: string };
type Customer = BillingCustomerContext & { projectId: string };
type Items = { catalogIds: string[]; documentIds: string[] };

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DOCUMENT_NAME_MAX = 200;

const catalogNotFound = () => new AppError("NOT_FOUND", "Catalog not found.");

/** Null off hosted, where there is no plan and so no character limit. */
async function currentLimit(organizationId: string): Promise<number | null> {
  if (!(await isHostedServerAuthMode())) return null;
  return limitFor("knowledge_chars", await getPaidPlanId(organizationId), true);
}

async function list(
  input: Scope & { base: KnowledgeListBase; catalogId?: string; q?: string },
): Promise<KnowledgeListResult> {
  const { base, catalogId, q, organizationId } = input;
  await KnowledgeRepository.failStaleIngests(organizationId);
  const trash = base === "trash";
  const [catalogs, trashed, liveDocs, listed, inTrashed, materials, used] =
    await Promise.all([
      KnowledgeRepository.listCatalogs(input, { trashed: false }),
      trash ? KnowledgeRepository.listCatalogs(input, { trashed: true }) : [],
      KnowledgeRepository.listDocuments(input, { trashed: false }),
      trash ? KnowledgeRepository.listDocuments(input, { trashed: true }) : [],
      trash ? KnowledgeRepository.listDocumentsOfTrashedCatalogs(input) : [],
      KnowledgeRepository.listMaterials(input),
      KnowledgeRepository.getUsedChars(input.organizationId),
    ]);
  const coverage = coverageByDocument(materials);
  const inCatalog = catalogId
    ? new Set(subtreeIds(catalogs, [catalogId]))
    : null;
  const needle = q?.trim().toLowerCase();

  const documents = (trash ? listed : liveDocs).filter(
    (doc) =>
      (base === "all" || trash || baseOf(doc.catalogProjectId) === base) &&
      (!inCatalog || inCatalog.has(doc.catalogId)) &&
      (!needle || doc.name.toLowerCase().includes(needle)),
  );

  // Only the root of each deletion: a catalog trashed with its parent restores with it.
  const trashedAt = new Map(trashed.map((c) => [c.id, c.deletedAt]));
  const trashedRoots = trashed.filter(
    (c) => !c.parentId || trashedAt.get(c.parentId) !== c.deletedAt,
  );

  return {
    catalogs: sortBy(catalogs, (c) => c.name.toLowerCase()).map((c) =>
      catalogView(c, liveDocs, coverage),
    ),
    trashedCatalogs: sortBy(trashedRoots, [
      (c) => c.deletedAt ?? "",
      "desc",
    ]).map((c) =>
      catalogView(
        c,
        inTrashed.filter((doc) => doc.deletedAt === c.deletedAt),
        coverage,
      ),
    ),
    documents: sortBy(documents, [(doc) => doc.updatedAt, "desc"]).map((doc) =>
      documentView(doc, coverage),
    ),
    usage: { chars: used, limit: await currentLimit(input.organizationId) },
    taggingAvailable: Boolean(getOpenRouterAccess(env)),
  };
}

async function createCatalog(
  input: Scope & { name: string; base: KnowledgeBase; parentId?: string },
): Promise<{ catalogId: string }> {
  let projectId = input.base === "shared" ? null : input.projectId;
  if (input.parentId) {
    const parent = await KnowledgeRepository.getCatalog(input, input.parentId);
    if (!parent || parent.deletedAt) throw catalogNotFound();
    projectId = parent.projectId;
  }
  const catalogId = crypto.randomUUID();
  const now = new Date().toISOString();
  await KnowledgeRepository.createCatalog({
    id: catalogId,
    organizationId: input.organizationId,
    projectId,
    parentId: input.parentId ?? null,
    topic: null,
    name: input.name,
    createdAt: now,
    updatedAt: now,
  });
  return { catalogId };
}

async function renameCatalog(
  input: Scope & { catalogId: string; name: string },
): Promise<void> {
  await KnowledgeRepository.renameCatalog(
    input,
    input.catalogId,
    input.name,
    new Date().toISOString(),
  );
}

async function moveCatalog(
  input: Scope & { catalogId: string; targetBase: KnowledgeBase },
): Promise<void> {
  const catalogs = await KnowledgeRepository.listCatalogs(input, {
    trashed: false,
  });
  if (!catalogs.some((c) => c.id === input.catalogId)) throw catalogNotFound();
  await KnowledgeRepository.moveCatalogs(
    input,
    input.catalogId,
    subtreeIds(catalogs, [input.catalogId]),
    input.targetBase === "shared" ? null : input.projectId,
    new Date().toISOString(),
  );
}

async function deleteItems(input: Scope & Items): Promise<void> {
  const [catalogs, documents] = await Promise.all([
    KnowledgeRepository.listCatalogs(input, { trashed: false }),
    KnowledgeRepository.listDocuments(input, { trashed: false }),
  ]);
  const catalogIds = new Set(catalogs.map((c) => c.id));
  const documentIds = new Set(documents.map((doc) => doc.id));
  if (
    !input.catalogIds.every((id) => catalogIds.has(id)) ||
    !input.documentIds.every((id) => documentIds.has(id))
  ) {
    throw new AppError("NOT_FOUND", "Item not found.");
  }
  await KnowledgeRepository.trashItems(
    input.organizationId,
    {
      catalogIds: subtreeIds(catalogs, input.catalogIds),
      documentIds: input.documentIds,
    },
    new Date().toISOString(),
  );
}

async function restoreItems(input: Scope & Items): Promise<void> {
  const [trashed, inLiveCatalogs, inTrashedCatalogs] = await Promise.all([
    KnowledgeRepository.listCatalogs(input, { trashed: true }),
    KnowledgeRepository.listDocuments(input, { trashed: true }),
    KnowledgeRepository.listDocumentsOfTrashedCatalogs(input),
  ]);
  const trashedAt = new Map(trashed.map((c) => [c.id, c.deletedAt]));
  if (!input.catalogIds.every((id) => trashedAt.has(id)))
    throw catalogNotFound();

  // Each catalog comes back with the subcatalogs trashed in the same deletion.
  const catalogIds = new Set<string>();
  for (const rootId of input.catalogIds) {
    const sameDeletion = trashed.filter(
      (c) => c.deletedAt === trashedAt.get(rootId),
    );
    for (const id of subtreeIds(sameDeletion, [rootId])) catalogIds.add(id);
  }

  // ...and with its documents carrying that stamp.
  const restored = new Map<string, number>();
  for (const doc of inTrashedCatalogs) {
    if (
      catalogIds.has(doc.catalogId) &&
      doc.deletedAt === trashedAt.get(doc.catalogId)
    ) {
      restored.set(doc.id, doc.charCount);
    }
  }
  for (const id of input.documentIds) {
    if (restored.has(id)) continue;
    const doc = inLiveCatalogs.find((d) => d.id === id);
    if (doc) {
      restored.set(id, doc.charCount);
    } else if (inTrashedCatalogs.some((d) => d.id === id)) {
      throw new AppError("VALIDATION_ERROR", "Restore its catalog first.");
    } else {
      throw new AppError("NOT_FOUND", "Document not found.");
    }
  }

  const parentOf = new Map(trashed.map((c) => [c.id, c.parentId]));
  const detachParentIds = [...catalogIds].filter((id) => {
    const parentId = parentOf.get(id);
    return parentId && trashedAt.has(parentId) && !catalogIds.has(parentId);
  });

  await KnowledgeRepository.restoreItems(
    input.organizationId,
    {
      catalogIds: [...catalogIds],
      documentIds: [...restored.keys()],
      chars: [...restored.values()].reduce((sum, n) => sum + n, 0),
      limit: await currentLimit(input.organizationId),
      detachParentIds,
    },
    new Date().toISOString(),
  );
}

/** One project catalog per active AI visibility topic that has none yet. */
async function createCatalogsFromTopics(
  input: Scope,
): Promise<{ created: string[] }> {
  const [topics, catalogs] = await Promise.all([
    KnowledgeRepository.listActiveTopics(input.projectId),
    KnowledgeRepository.listCatalogs(input, { trashed: false }),
  ]);
  const covered = new Set(
    catalogs
      .filter((c) => c.projectId === input.projectId && c.topic !== null)
      .map((c) => c.topic),
  );
  const stamp = new Date().toISOString();
  await KnowledgeRepository.createTopicCatalogs(
    topics
      .filter((topic) => !covered.has(topic))
      .map((topic) => ({
        id: crypto.randomUUID(),
        organizationId: input.organizationId,
        projectId: input.projectId,
        parentId: null,
        topic,
        name: topic,
        createdAt: stamp,
        updatedAt: stamp,
      })),
  );
  // Re-read: a name already taken in the project skipped its insert.
  const after = await KnowledgeRepository.listCatalogs(input, {
    trashed: false,
  });
  return {
    created: after
      .filter((c) => c.createdAt === stamp && c.topic !== null)
      .map((c) => c.name),
  };
}

/** Admits the text against the character limit, stores it and starts tagging. */
async function addDocument(input: {
  customer: Customer;
  catalogId: string;
  kind: KnowledgeDocumentView["kind"];
  name: string;
  text: string;
  mimeType: string;
  sourceUrl?: string;
}): Promise<{ documentId: string }> {
  const { customer, text } = input;
  const { organizationId, projectId } = customer;
  const catalog = await KnowledgeRepository.getCatalog(
    { organizationId, projectId },
    input.catalogId,
  );
  if (!catalog || catalog.deletedAt) throw catalogNotFound();

  // The guarded upsert in the repository admits concurrent uploads; this only
  // catches one document larger than the whole limit, which its insert branch
  // would let through.
  const limit = await currentLimit(organizationId);
  if (limit !== null && text.length > limit) {
    const used = await KnowledgeRepository.getUsedChars(organizationId);
    throw new AppError(
      "ALLOWANCE_EXHAUSTED",
      `The knowledge base is limited to ${limit} characters on your plan (${used} used). Delete documents to make room.`,
      { limit: String(limit), used: String(used) },
    );
  }

  const documentId = crypto.randomUUID();
  const now = new Date().toISOString();
  await KnowledgeRepository.addDocument({
    doc: {
      id: documentId,
      organizationId,
      catalogId: catalog.id,
      kind: input.kind,
      name: input.name.slice(0, DOCUMENT_NAME_MAX),
      mimeType: input.mimeType,
      sourceUrl: input.sourceUrl ?? null,
      charCount: text.length,
      status: "processing",
      createdBy: customer.userId,
      createdAt: now,
      updatedAt: now,
    },
    content: text,
    limit,
  });

  await startIngest(customer, documentId, documentId);
  return { documentId };
}

/**
 * The Workflow instance id is the subject id and can't be reused, so a retry
 * passes a fresh one.
 */
async function startIngest(
  customer: Customer,
  documentId: string,
  subjectId: string,
): Promise<void> {
  const { organizationId, projectId } = customer;
  try {
    await startGrowthJob(env, {
      kind: "knowledgeIngest",
      projectId,
      organizationId,
      subjectId,
      documentId,
      customer,
    });
  } catch (error) {
    // The document stays and keeps its characters; the user retries it.
    console.warn("knowledge ingest did not start", error);
    await KnowledgeRepository.failIngest(
      documentId,
      "Processing did not start. Retry tagging the document.",
      new Date().toISOString(),
    );
  }
}

/** Tags a failed document again. Billing is per attempt inside the job. */
async function retryTagging(input: {
  customer: Customer;
  documentId: string;
}): Promise<{ documentId: string }> {
  const { customer } = input;
  const documents = await KnowledgeRepository.listDocuments(customer, {
    trashed: false,
  });
  const doc = documents.find((d) => d.id === input.documentId);
  if (!doc) throw new AppError("NOT_FOUND", "Document not found.");
  const notFailed = new AppError(
    "CONFLICT",
    "Only a document whose tagging failed can be retried.",
  );
  if (doc.status !== "failed") throw notFailed;
  const restarted = await KnowledgeRepository.restartIngest(
    customer.organizationId,
    doc.id,
    new Date().toISOString(),
  );
  if (!restarted) throw notFailed;
  await startIngest(customer, doc.id, crypto.randomUUID());
  return { documentId: doc.id };
}

async function uploadDocument(input: {
  customer: Customer;
  catalogId: string;
  file: File;
}): Promise<{ documentId: string }> {
  const { text, mimeType } = await extractKnowledgeFile(input.file);
  return addDocument({
    customer: input.customer,
    catalogId: input.catalogId,
    kind: "file",
    name: input.file.name,
    text,
    mimeType,
  });
}

async function addText(input: {
  customer: Customer;
  catalogId: string;
  name: string;
  text: string;
}): Promise<{ documentId: string }> {
  return addDocument({
    customer: input.customer,
    catalogId: input.catalogId,
    kind: "text",
    name: input.name,
    text: capKnowledgeText(input.text),
    mimeType: "text/plain",
  });
}

async function addUrl(input: {
  customer: Customer;
  catalogId: string;
  url: string;
  name?: string;
}): Promise<{ documentId: string }> {
  if (!isCrawlableUrl(input.url)) {
    throw new AppError("VALIDATION_ERROR", "This URL can't be read.");
  }
  const { pages } = await readPages(
    [input.url],
    1,
    undefined,
    KNOWLEDGE_MAX_DOCUMENT_CHARS,
    true,
  );
  const page = pages[0];
  const text = page ? capKnowledgeText(page.text) : "";
  if (!page || !text) {
    throw new AppError("VALIDATION_ERROR", "We couldn't read that page.");
  }
  return addDocument({
    customer: input.customer,
    catalogId: input.catalogId,
    kind: "url",
    name: input.name ?? page.title ?? page.url,
    text,
    mimeType: "text/html",
    sourceUrl: page.url,
  });
}

/** Maintenance: deletes what has sat in the trash for 30 days. */
async function purgeTrash(): Promise<void> {
  await KnowledgeRepository.purgeTrashedBefore(
    new Date(Date.now() - TRASH_RETENTION_MS).toISOString(),
  );
}

export const KnowledgeService = {
  list,
  createCatalog,
  renameCatalog,
  moveCatalog,
  deleteItems,
  restoreItems,
  createCatalogsFromTopics,
  getTopicExcerpts,
  uploadDocument,
  addText,
  addUrl,
  retryTagging,
  purgeTrash,
};
