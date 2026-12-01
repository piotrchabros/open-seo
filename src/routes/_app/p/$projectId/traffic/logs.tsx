import { createFileRoute } from "@tanstack/react-router";
import { TrafficLogs } from "@/client/features/traffic/TrafficLogs";
import { RequireTrafficSite } from "@/client/features/traffic/TrafficShell";
import { trafficViewInput } from "@/client/features/traffic/queries";

export const Route = createFileRoute("/_app/p/$projectId/traffic/logs")({
  component: TrafficRoute,
});

function TrafficRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <RequireTrafficSite projectId={projectId}>
      <TrafficLogs
        projectId={projectId}
        input={trafficViewInput(projectId, search, { includeToday: true })}
      />
    </RequireTrafficSite>
  );
}
