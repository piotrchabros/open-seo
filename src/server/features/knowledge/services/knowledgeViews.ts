import type { KnowledgeRepository } from "@/server/features/knowledge/repositories/KnowledgeRepository";
import type {
  KnowledgeBase,
  KnowledgeCatalogView,
  KnowledgeDocumentView,
  KnowledgeMaterial,
} from "@/types/schemas/knowledge";

type CatalogRow = Awaited<
  ReturnType<typeof KnowledgeRepository.listCatalogs>
>[number];
type DocumentRow = Awaited<
  ReturnType<typeof KnowledgeRepository.listDocuments>
>[number];
type DocumentStats = Pick<DocumentRow, "id" | "catalogId" | "charCount">;
type Coverage = Map<string, KnowledgeMaterial[]>;

export const baseOf = (projectId: string | null): KnowledgeBase =>
  projectId === null ? "shared" : "project";

/** The roots plus every descendant reachable through `catalogs`. */
export function subtreeIds(
  catalogs: { id: string; parentId: string | null }[],
  rootIds: string[],
): string[] {
  const ids = new Set(rootIds);
  const queue = [...rootIds];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const child of catalogs) {
      if (child.parentId === id && !ids.has(child.id)) {
        ids.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return [...ids];
}

export function coverageByDocument(
  materials: { documentId: string; material: KnowledgeMaterial }[],
): Coverage {
  const coverage: Coverage = new Map();
  for (const { documentId, material } of materials) {
    coverage.set(documentId, [...(coverage.get(documentId) ?? []), material]);
  }
  return coverage;
}

/** Counts and coverage over the catalog's own documents among `documents`. */
export function catalogView(
  catalog: CatalogRow,
  documents: DocumentStats[],
  coverage: Coverage,
): KnowledgeCatalogView {
  const own = documents.filter((doc) => doc.catalogId === catalog.id);
  return {
    id: catalog.id,
    name: catalog.name,
    parentId: catalog.parentId,
    topic: catalog.topic,
    base: baseOf(catalog.projectId),
    documentCount: own.length,
    chars: own.reduce((sum, doc) => sum + doc.charCount, 0),
    coverage: [...new Set(own.flatMap((doc) => coverage.get(doc.id) ?? []))],
    deletedAt: catalog.deletedAt,
    updatedAt: catalog.updatedAt,
  };
}

export function documentView(
  doc: DocumentRow,
  coverage: Coverage,
): KnowledgeDocumentView {
  return {
    id: doc.id,
    catalogId: doc.catalogId,
    catalogName: doc.catalogName,
    base: baseOf(doc.catalogProjectId),
    kind: doc.kind,
    name: doc.name,
    mimeType: doc.mimeType,
    sourceUrl: doc.sourceUrl,
    charCount: doc.charCount,
    status: doc.status,
    error: doc.error,
    coverage: coverage.get(doc.id) ?? [],
    deletedAt: doc.deletedAt,
    updatedAt: doc.updatedAt,
  };
}
