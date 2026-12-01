import { createServerFn } from "@tanstack/react-start";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  brandGapEvidenceSchema,
  createGapRecommendationSchema,
  getBrandAnalysisSchema,
  startBrandAnalysisSchema,
} from "@/types/schemas/brandAnalysis";

export const estimateBrandAnalysis = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(startBrandAnalysisSchema)
  .handler(async ({ data, context }) =>
    BrandAnalysisService.estimate({
      projectId: context.projectId,
      from: data.from,
      to: data.to,
    }),
  );

export const startBrandAnalysis = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(startBrandAnalysisSchema)
  .handler(async ({ data, context }) =>
    BrandAnalysisService.start({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      from: data.from,
      to: data.to,
    }),
  );

export const getBrandAnalysis = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(getBrandAnalysisSchema)
  .handler(async ({ data, context }) =>
    BrandAnalysisService.get({
      projectId: context.projectId,
      organizationId: context.organizationId,
      runId: data.runId,
    }),
  );

export const getBrandGapEvidence = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(brandGapEvidenceSchema)
  .handler(async ({ data, context }) =>
    BrandAnalysisService.getEvidence(context.projectId, data.topicId),
  );

// gapPct only orders this project's own recommendations.
export const createGapRecommendation = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(createGapRecommendationSchema)
  .handler(async ({ data, context }) =>
    BrandAnalysisService.createRecommendationFromGap({
      projectId: context.projectId,
      topicId: data.topicId,
      gapPct: data.gapPct,
    }),
  );
