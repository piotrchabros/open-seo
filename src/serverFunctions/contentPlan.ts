import { createServerFn } from "@tanstack/react-start";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  contentProjectSchema,
  contentTopicRefSchema,
  contentTopicsQuerySchema,
  refreshTopicSearchDataSchema,
  startTopicBuildSchema,
  updateContentTopicSchema,
} from "@/types/schemas/contentPlan";

export const estimateTopicBuild = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentProjectSchema)
  .handler(async ({ context }) =>
    ContentTopicService.estimateBuild(context.projectId),
  );

export const getContentTopics = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentTopicsQuerySchema)
  .handler(async ({ data, context }) =>
    ContentTopicService.getTopics({ ...data, projectId: context.projectId }),
  );

export const getContentTopic = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentTopicRefSchema)
  .handler(async ({ data, context }) =>
    ContentTopicService.getTopic({
      projectId: context.projectId,
      organizationId: context.organizationId,
      topicId: data.topicId,
    }),
  );

export const startTopicBuild = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(startTopicBuildSchema)
  .handler(async ({ data, context }) =>
    ContentTopicService.startBuild({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      maxCostUsd: data.maxCostUsd,
    }),
  );

export const refreshTopicSearchData = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(refreshTopicSearchDataSchema)
  .handler(async ({ data, context }) =>
    ContentTopicService.refreshSearchData({
      projectId: context.projectId,
      days: data.days,
    }),
  );

export const updateContentTopic = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateContentTopicSchema)
  .handler(async ({ data, context }) =>
    ContentTopicService.updateTopic({
      projectId: context.projectId,
      action: data.action,
    }),
  );
