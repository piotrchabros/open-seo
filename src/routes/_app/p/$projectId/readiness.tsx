import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { readinessOverviewQueryOptions } from "@/client/features/readiness/queries";
import { ReadinessPage } from "@/client/features/readiness/ReadinessPage";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { readinessSearchSchema } from "@/types/schemas/readiness";

export const Route = createFileRoute("/_app/p/$projectId/readiness")({
  head: () => pageHead("AI readiness"),
  validateSearch: readinessSearchSchema,
  loader: ({ params }) => {
    void queryClient.prefetchQuery(
      readinessOverviewQueryOptions(params.projectId),
    );
  },
  component: ReadinessRoute,
});

function ReadinessRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <ReadinessPage
            projectId={projectId}
            auditId={search.audit}
            initialUrl={search.url}
            onDialogClose={() => {
              void navigate({ search: { audit: search.audit }, replace: true });
            }}
            onAuditChange={(id) => {
              void navigate({ search: { audit: id }, replace: true });
            }}
          />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
