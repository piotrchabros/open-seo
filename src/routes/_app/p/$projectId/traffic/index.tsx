import { createFileRoute } from "@tanstack/react-router";
import { TrafficOverview } from "@/client/features/traffic/TrafficOverview";
import { RequireTrafficSite } from "@/client/features/traffic/TrafficShell";
import { trafficViewInput } from "@/client/features/traffic/queries";

export const Route = createFileRoute("/_app/p/$projectId/traffic/")({
  component: TrafficRoute,
});

function TrafficRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <RequireTrafficSite projectId={projectId}>
      <TrafficOverview
        projectId={projectId}
        input={trafficViewInput(projectId, search)}
      />
    </RequireTrafficSite>
  );
}
