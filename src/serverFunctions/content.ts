import { createServerFn } from "@tanstack/react-start";
import { ContentService } from "@/server/features/content/services/ContentService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  contentItemRefSchema,
  contentOverviewSchema,
  contentVersionRefSchema,
  createContentItemSchema,
  parseContentUpload,
  requestIndexingSchema,
  saveContentSeoSchema,
  saveContentStepSchema,
  saveContentVersionSchema,
  setContentRecommendationStatusSchema,
  updateContentStatusSchema,
} from "@/types/schemas/content";

function customerOf(context: {
  organizationId: string;
  userId: string;
  userEmail: string;
  projectId: string;
}) {
  return {
    organizationId: context.organizationId,
    userId: context.userId,
    userEmail: context.userEmail,
    projectId: context.projectId,
  };
}

export const getContentOverview = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentOverviewSchema)
  .handler(async ({ data, context }) =>
    ContentService.getOverview({
      ...data,
      projectId: context.projectId,
      organizationId: context.organizationId,
    }),
  );

export const getContentItem = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentItemRefSchema)
  .handler(async ({ data, context }) =>
    ContentService.getItem({
      projectId: context.projectId,
      organizationId: context.organizationId,
      itemId: data.itemId,
    }),
  );

export const getContentVersion = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentVersionRefSchema)
  .handler(async ({ data, context }) =>
    ContentService.getVersion({
      projectId: context.projectId,
      itemId: data.itemId,
      versionId: data.versionId,
    }),
  );

export const createContentItem = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(createContentItemSchema)
  .handler(async ({ data, context }) =>
    ContentService.createItem({ ...data, customer: customerOf(context) }),
  );

export const createContentItemFromUpload = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(parseContentUpload)
  .handler(async ({ data, context }) =>
    ContentService.createItemFromFile({
      customer: customerOf(context),
      file: data.file,
    }),
  );

export const saveContentStep = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveContentStepSchema)
  .handler(async ({ data, context }) =>
    ContentService.saveStep({ ...data, customer: customerOf(context) }),
  );

export const generateArticle = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(contentItemRefSchema)
  .handler(async ({ data, context }) =>
    ContentService.generateArticle({
      customer: customerOf(context),
      itemId: data.itemId,
    }),
  );

export const saveContentVersion = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveContentVersionSchema)
  .handler(async ({ data, context }) =>
    ContentService.saveVersion({ ...data, customer: customerOf(context) }),
  );

/** @public Used by the editor's SEO fields (A3). */
export const saveContentSeo = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveContentSeoSchema)
  .handler(async ({ data, context }) =>
    ContentService.saveSeo({ ...data, customer: customerOf(context) }),
  );

export const updateContentStatus = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateContentStatusSchema)
  .handler(async ({ data, context }) =>
    ContentService.updateStatus({
      customer: customerOf(context),
      itemId: data.itemId,
      status: data.status,
      publicationUrl: data.publicationUrl,
    }),
  );

export const requestIndexing = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(requestIndexingSchema)
  .handler(async ({ data, context }) =>
    ContentService.requestIndexing({
      customer: customerOf(context),
      itemIds: data.itemIds,
    }),
  );

export const setContentRecommendationStatus = createServerFn({
  method: "POST",
})
  .middleware(requireProjectContext)
  .validator(setContentRecommendationStatusSchema)
  .handler(async ({ data, context }) =>
    ContentService.setRecommendationStatus({
      ...data,
      projectId: context.projectId,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );
