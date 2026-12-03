import { createServerFn } from "@tanstack/react-start";
import { GrowthAnalysisService } from "@/server/features/growth-analysis/services/GrowthAnalysisService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import { growthProjectSchema } from "@/types/schemas/growthActions";
import {
  growthAnalysisQuerySchema,
  resumeGrowthAnalysisSchema,
  startGrowthAnalysisSchema,
} from "@/types/schemas/growthAnalysis";

export const estimateGrowthAnalysis = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthProjectSchema)
  .handler(async ({ context }) =>
    GrowthAnalysisService.estimate(context.projectId),
  );

export const startGrowthAnalysis = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(startGrowthAnalysisSchema)
  .handler(async ({ data, context }) =>
    GrowthAnalysisService.start({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      maxCostUsd: data.maxCostUsd,
    }),
  );

export const resumeGrowthAnalysis = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(resumeGrowthAnalysisSchema)
  .handler(async ({ data, context }) =>
    GrowthAnalysisService.resume({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      analysisId: data.analysisId,
      maxCostUsd: data.maxCostUsd,
    }),
  );

export const listGrowthAnalyses = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthProjectSchema)
  .handler(async ({ context }) =>
    GrowthAnalysisService.list(context.projectId),
  );

export const getGrowthAnalysis = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(growthAnalysisQuerySchema)
  .handler(async ({ data, context }) =>
    GrowthAnalysisService.get(context.projectId, data.analysisId),
  );
