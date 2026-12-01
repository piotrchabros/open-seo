import { createServerFn } from "@tanstack/react-start";
import {
  loadAiVisibilityMetrics,
  loadAiVisibilityMovers,
} from "@/server/features/ai-visibility/services/aiVisibilityMetrics";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  aiMetricsInputSchema,
  aiMoversInputSchema,
} from "@/types/schemas/ai-visibility";

export const getAiVisibilityMetrics = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(aiMetricsInputSchema)
  .handler(({ data, context }) =>
    loadAiVisibilityMetrics({ ...data, projectId: context.projectId }),
  );

export const getAiVisibilityMovers = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(aiMoversInputSchema)
  .handler(({ data, context }) =>
    loadAiVisibilityMovers({ ...data, projectId: context.projectId }),
  );
