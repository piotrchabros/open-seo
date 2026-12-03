import { createServerFn } from "@tanstack/react-start";
import { ContentPlanService } from "@/server/features/content-plan/services/ContentPlanService";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { TopicTitleService } from "@/server/features/content-plan/services/topicTitles";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  acceptContentTopicsSchema,
  createArticleFromTitleSchema,
  contentPlanOverviewSchema,
  contentPlanQuerySchema,
  contentProjectSchema,
  contentTopicRefSchema,
  contentTopicsQuerySchema,
  planItemRefSchema,
  polishTopicTitlesSchema,
  refreshTopicSearchDataSchema,
  setPlanCapacitySchema,
  startTopicBuildSchema,
  updateContentTopicSchema,
  updatePlanItemSchema,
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

export const getContentPlan = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentPlanQuerySchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.getPlan({ ...data, projectId: context.projectId }),
  );

export const acceptContentTopics = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(acceptContentTopicsSchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.accept({
      projectId: context.projectId,
      topicIds: data.topicIds,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const removePlanItem = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(planItemRefSchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.unaccept({
      projectId: context.projectId,
      ref: { planItemId: data.planItemId },
    }),
  );

export const updatePlanItem = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updatePlanItemSchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.updateItem({
      projectId: context.projectId,
      organizationId: context.organizationId,
      ref: { planItemId: data.planItemId },
      dueDate: data.dueDate,
      authorUserId: data.authorUserId,
    }),
  );

export const setPlanCapacity = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(setPlanCapacitySchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.setCapacity({
      projectId: context.projectId,
      perMonth: data.perMonth,
    }),
  );

export const getContentPlanOverview = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentPlanOverviewSchema)
  .handler(async ({ data, context }) =>
    ContentPlanService.getOverview({
      projectId: context.projectId,
      from: data.from,
      to: data.to,
    }),
  );

export const getTopicTitles = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(contentTopicRefSchema)
  .handler(async ({ data, context }) =>
    TopicTitleService.getTopicTitles({
      projectId: context.projectId,
      topicId: data.topicId,
    }),
  );

export const createArticleFromTitle = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(createArticleFromTitleSchema)
  .handler(async ({ data, context }) =>
    TopicTitleService.createArticleFromTitle({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      topicId: data.topicId,
      title: data.title,
      keyword: data.keyword,
    }),
  );

export const polishTopicTitles = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(polishTopicTitlesSchema)
  .handler(async ({ data, context }) =>
    TopicTitleService.polishTopicTitles({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      topicId: data.topicId,
      maxCostUsd: data.maxCostUsd,
    }),
  );
