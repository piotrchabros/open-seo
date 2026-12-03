import { createServerFn } from "@tanstack/react-start";
import { CitedPageService } from "@/server/features/growth-actions/services/CitedPageService";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { ImpactService } from "@/server/features/growth-actions/services/ImpactService";
import { AppError } from "@/server/lib/errors";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  changeGrowthActionStatusSchema,
  checkCitedPagesSchema,
  citedPagesSchema,
  createGrowthActionSchema,
  generateOutreachDraftSchema,
  growthActionRefSchema,
  growthActionViewSchema,
  growthImpactSchema,
  growthIssuePagesSchema,
  growthProjectSchema,
  recheckGrowthActionSchema,
  setCitedPageClassSchema,
  submitActionIndexingSchema,
  updateGrowthActionSchema,
} from "@/types/schemas/growthActions";

export const getGrowthActions = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthActionViewSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.listActionsForApp({
      ...data,
      projectId: context.projectId,
    }),
  );

export const getGrowthAction = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthActionRefSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.getAction({
      projectId: context.projectId,
      actionId: data.actionId,
    }),
  );

export const getGrowthIssues = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthProjectSchema)
  .handler(async ({ context }) =>
    GrowthActionService.getIssues({ projectId: context.projectId }),
  );

export const getGrowthIssuePages = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthIssuePagesSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.getIssuePages({
      projectId: context.projectId,
      auditId: data.auditId,
      issueType: data.issueType,
    }),
  );

export const getGrowthImpact = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthImpactSchema)
  .handler(async ({ data, context }) =>
    ImpactService.listImpact({ ...data, projectId: context.projectId }),
  );

export const createGrowthAction = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(createGrowthActionSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.createAction({
      ...data,
      projectId: context.projectId,
      organizationId: context.organizationId,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const updateGrowthAction = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateGrowthActionSchema)
  .handler(async ({ data, context }) => {
    const { projectId, organizationId } = context;
    const { skipped } = await GrowthActionService.updateAction({
      projectId,
      organizationId,
      actionIds: [data.actionId],
      patch: data.patch,
    });
    if (skipped.length > 0) {
      throw new AppError("NOT_FOUND", skipped[0].reason);
    }
    return GrowthActionService.readAction({
      projectId,
      actionId: data.actionId,
    });
  });

export const changeGrowthActionStatus = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(changeGrowthActionStatusSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.changeStatus({
      projectId: context.projectId,
      actionIds: data.actionIds,
      to: data.to,
      note: data.note,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const listAssignableMembers = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthProjectSchema)
  .handler(async ({ context }) =>
    GrowthActionService.listAssignableMembers({
      organizationId: context.organizationId,
    }),
  );

export const startActionContent = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(growthActionRefSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.startActionContent({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      actionId: data.actionId,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const submitActionIndexing = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(submitActionIndexingSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.submitActionIndexing({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      actionId: data.actionId,
      urls: data.urls,
      confirmed: data.confirmed,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const recheckGrowthAction = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(recheckGrowthActionSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.recheckAction({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      actionId: data.actionId,
      confirmed: data.confirmed,
    }),
  );

export const getCitedPages = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(citedPagesSchema)
  .handler(async ({ data, context }) =>
    CitedPageService.listCitedPages({ ...data, projectId: context.projectId }),
  );

export const setCitedPageClass = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(setCitedPageClassSchema)
  .handler(async ({ data, context }) =>
    CitedPageService.setClass({ ...data, projectId: context.projectId }),
  );

export const checkCitedPages = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(checkCitedPagesSchema)
  .handler(async ({ data, context }) =>
    CitedPageService.startCheck({
      projectId: context.projectId,
      organizationId: context.organizationId,
      pageIds: data.citedPageIds,
    }),
  );

export const generateOutreachDraft = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(generateOutreachDraftSchema)
  .handler(async ({ data, context }) =>
    GrowthActionService.generateOutreachDraft({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      actionId: data.actionId,
      maxCostUsd: data.maxCostUsd,
    }),
  );
