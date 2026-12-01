import { queryOptions } from "@tanstack/react-query";
import { getAiAds } from "@/serverFunctions/aiAds";
import type { AiEngine } from "@/shared/ai-visibility";

export type AiAdsData = Awaited<ReturnType<typeof getAiAds>>;

export const aiAdsQueryOptions = (
  projectId: string,
  window: { engine: AiEngine; from: string; to: string },
) =>
  queryOptions({
    queryKey: ["ai-ads", projectId, window.engine, window.from, window.to],
    queryFn: () => getAiAds({ data: { projectId, ...window } }),
  });
