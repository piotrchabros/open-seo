import {
  createFileRoute,
  Outlet,
  useMatchRoute,
  useNavigate,
} from "@tanstack/react-router";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { TrafficHeader } from "@/client/features/traffic/TrafficShell";
import { trafficSetupQueryOptions } from "@/client/features/traffic/queries";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { trafficSearchSchema } from "@/types/schemas/traffic";

export const Route = createFileRoute("/_app/p/$projectId/traffic")({
  head: () => pageHead("AI traffic"),
  validateSearch: trafficSearchSchema,
  loader: ({ params }) => {
    void queryClient.prefetchQuery(trafficSetupQueryOptions(params.projectId));
  },
  component: TrafficLayout,
});

function TrafficLayout() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const matchRoute = useMatchRoute();
  const onSettings = Boolean(
    matchRoute({ to: "/p/$projectId/traffic/settings", params: { projectId } }),
  );

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <TrafficHeader
            projectId={projectId}
            search={search}
            showFilters={!onSettings}
            onSearchChange={(update) => {
              void navigate({
                search: (prev) => ({ ...prev, ...update }),
                replace: true,
              });
            }}
          />
          <Outlet />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
