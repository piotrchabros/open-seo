import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import {
  KNOWLEDGE_DOCUMENT_KINDS,
  KNOWLEDGE_DOCUMENT_STATUSES,
  KNOWLEDGE_MATERIALS,
} from "@/types/schemas/knowledge";
import { projects } from "./app.schema";
import { organization } from "./better-auth-schema";

// Catalogs are shared (projectId null) or belong to one project. Names are
// unique per scope among live catalogs only, so a trashed name can be reused.
export const knowledgeCatalogs = sqliteTable(
  "knowledge_catalogs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    parentId: text("parent_id").references(
      (): AnySQLiteColumn => knowledgeCatalogs.id,
      {
        onDelete: "cascade",
      },
    ),
    topic: text("topic"),
    name: text("name").notNull(),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("knowledge_catalogs_shared_name_idx")
      .on(t.organizationId, t.name)
      .where(sql`${t.projectId} IS NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex("knowledge_catalogs_project_name_idx")
      .on(t.projectId, t.name)
      .where(sql`${t.deletedAt} IS NULL`),
    index("knowledge_catalogs_org_idx").on(t.organizationId, t.projectId),
  ],
);

export const knowledgeDocuments = sqliteTable(
  "knowledge_documents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    catalogId: text("catalog_id")
      .notNull()
      .references(() => knowledgeCatalogs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: KNOWLEDGE_DOCUMENT_KINDS }).notNull(),
    name: text("name").notNull(),
    mimeType: text("mime_type"),
    sourceUrl: text("source_url"),
    charCount: integer("char_count").notNull(),
    status: text("status", { enum: KNOWLEDGE_DOCUMENT_STATUSES })
      .notNull()
      .default("processing"),
    error: text("error"),
    deletedAt: text("deleted_at"),
    // The uploader's user id; no FK so documents outlive the account.
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("knowledge_documents_catalog_idx").on(t.catalogId),
    index("knowledge_documents_org_deleted_idx").on(
      t.organizationId,
      t.deletedAt,
    ),
  ],
);

export const knowledgeDocumentTexts = sqliteTable("knowledge_document_texts", {
  documentId: text("document_id")
    .primaryKey()
    .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
});

// Which kinds of material a document covers, for catalog coverage chips.
export const knowledgeDocumentMaterials = sqliteTable(
  "knowledge_document_materials",
  {
    documentId: text("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    material: text("material", { enum: KNOWLEDGE_MATERIALS }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.material] })],
);

// Running character total per organization, against the plan limit.
export const knowledgeUsage = sqliteTable("knowledge_usage", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  chars: integer("chars").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});
