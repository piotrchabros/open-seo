import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ActionsPage } from "@/client/features/growth-actions/ActionsPage";
import { growthActionsQueryOptions } from "@/client/features/growth-actions/queries";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { actionsSearchSchema } from "@/types/schemas/growthActions";

export const Route = createFileRoute("/_app/p/$projectId/actions")({
  head: () => pageHead("Actions"),
  validateSearch: actionsSearchSchema,
  loader: ({ params }) => {
    void queryClient.prefetchQuery(
      growthActionsQueryOptions(params.projectId, "review"),
    );
  },
  component: ActionsRoute,
});

function ActionsRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <ActionsPage
            projectId={projectId}
            search={search}
            onSearchChange={(patch) => {
              void navigate({
                // Another tab starts without this tab's filters.
                search: (prev) => (patch.tab ? patch : { ...prev, ...patch }),
                replace: true,
              });
            }}
          />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
