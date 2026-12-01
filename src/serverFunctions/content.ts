import { createServerFn } from "@tanstack/react-start";
import { ContentService } from "@/server/features/content/services/ContentService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  contentOverviewSchema,
  requestIndexingSchema,
  updateContentStatusSchema,
} from "@/types/schemas/content";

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

export const updateContentStatus = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateContentStatusSchema)
  .handler(async ({ data, context }) =>
    ContentService.updateStatus({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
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
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      itemIds: data.itemIds,
    }),
  );
