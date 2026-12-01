import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { AiAdsPage } from "@/client/features/ai-ads/AiAdsPage";
import { aiTrackerQueryOptions } from "@/client/features/ai-visibility/shared";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { aiEngineSchema } from "@/types/schemas/ai-visibility";

export const Route = createFileRoute("/_app/p/$projectId/ai-ads")({
  head: () => pageHead("AI Ads"),
  validateSearch: z.object({
    engine: aiEngineSchema.optional().catch(undefined),
  }),
  loader: ({ params }) => {
    void queryClient.prefetchQuery(aiTrackerQueryOptions(params.projectId));
  },
  component: AiAdsRoute,
});

function AiAdsRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <AiAdsPage
          projectId={projectId}
          engine={search.engine}
          onEngineChange={(engine) => {
            void navigate({ search: { engine }, replace: true });
          }}
        />
      </div>
    </div>
  );
}
