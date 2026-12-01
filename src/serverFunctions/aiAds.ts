import { createServerFn } from "@tanstack/react-start";
import { getAiAds as loadAiAds } from "@/server/features/ai-visibility/services/aiAds";
import { requireProjectContext } from "@/serverFunctions/middleware";
import { aiAdsInputSchema } from "@/types/schemas/ai-visibility";

export const getAiAds = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(aiAdsInputSchema)
  .handler(({ data, context }) =>
    loadAiAds({ ...data, projectId: context.projectId }),
  );
