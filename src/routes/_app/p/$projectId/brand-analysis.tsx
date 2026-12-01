import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AiResearchSetupGate } from "@/client/features/ai-visibility/AiResearchSetupGate";
import { aiResearchSetupQueryOptions } from "@/client/features/ai-visibility/shared";
import { brandAnalysisQueryOptions } from "@/client/features/brand-analysis/queries";
import { BrandAnalysisPage } from "@/client/features/brand-analysis/BrandAnalysisPage";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { brandAnalysisSearchSchema } from "@/types/schemas/brandAnalysis";

export const Route = createFileRoute("/_app/p/$projectId/brand-analysis")({
  head: () => pageHead("Brand Analysis"),
  validateSearch: brandAnalysisSearchSchema,
  loader: ({ params, location }) => {
    void queryClient.prefetchQuery(
      aiResearchSetupQueryOptions(params.projectId),
    );
    void queryClient.prefetchQuery(
      brandAnalysisQueryOptions(
        params.projectId,
        brandAnalysisSearchSchema.safeParse(location.search).data?.run,
      ),
    );
  },
  component: BrandAnalysisRoute,
});

function BrandAnalysisRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <AiResearchSetupGate projectId={projectId}>
            <BrandAnalysisPage
              projectId={projectId}
              runId={search.run}
              onRunChange={(id) => {
                void navigate({ search: { run: id }, replace: true });
              }}
            />
          </AiResearchSetupGate>
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
