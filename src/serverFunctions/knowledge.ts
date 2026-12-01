import { createServerFn } from "@tanstack/react-start";
import { KnowledgeService } from "@/server/features/knowledge/services/KnowledgeService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  addKnowledgeTextSchema,
  addKnowledgeUrlSchema,
  createCatalogSchema,
  knowledgeItemsSchema,
  knowledgeProjectSchema,
  listKnowledgeSchema,
  moveCatalogSchema,
  parseKnowledgeUpload,
  renameCatalogSchema,
  retryKnowledgeDocumentSchema,
} from "@/types/schemas/knowledge";

export const listKnowledge = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(listKnowledgeSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.list({
      organizationId: context.organizationId,
      projectId: context.projectId,
      base: data.base,
      catalogId: data.catalogId,
      q: data.q,
    }),
  );

export const createCatalog = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(createCatalogSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.createCatalog({
      organizationId: context.organizationId,
      projectId: context.projectId,
      name: data.name,
      base: data.base,
      parentId: data.parentId,
    }),
  );

export const renameCatalog = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(renameCatalogSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.renameCatalog({
      organizationId: context.organizationId,
      projectId: context.projectId,
      catalogId: data.catalogId,
      name: data.name,
    }),
  );

export const moveCatalog = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(moveCatalogSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.moveCatalog({
      organizationId: context.organizationId,
      projectId: context.projectId,
      catalogId: data.catalogId,
      targetBase: data.targetBase,
    }),
  );

export const deleteItems = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(knowledgeItemsSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.deleteItems({
      organizationId: context.organizationId,
      projectId: context.projectId,
      catalogIds: data.catalogIds,
      documentIds: data.documentIds,
    }),
  );

export const restoreItems = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(knowledgeItemsSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.restoreItems({
      organizationId: context.organizationId,
      projectId: context.projectId,
      catalogIds: data.catalogIds,
      documentIds: data.documentIds,
    }),
  );

export const createCatalogsFromTopics = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(knowledgeProjectSchema)
  .handler(async ({ context }) =>
    KnowledgeService.createCatalogsFromTopics({
      organizationId: context.organizationId,
      projectId: context.projectId,
    }),
  );

export const uploadKnowledgeDocument = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(parseKnowledgeUpload)
  .handler(async ({ data, context }) =>
    KnowledgeService.uploadDocument({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      catalogId: data.catalogId,
      file: data.file,
    }),
  );

export const addKnowledgeText = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(addKnowledgeTextSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.addText({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      catalogId: data.catalogId,
      name: data.name,
      text: data.text,
    }),
  );

export const addKnowledgeUrl = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(addKnowledgeUrlSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.addUrl({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      catalogId: data.catalogId,
      url: data.url,
      name: data.name,
    }),
  );

export const retryKnowledgeTagging = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(retryKnowledgeDocumentSchema)
  .handler(async ({ data, context }) =>
    KnowledgeService.retryTagging({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      documentId: data.documentId,
    }),
  );
