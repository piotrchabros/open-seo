import { createFileRoute } from "@tanstack/react-router";
import { AiTrafficTab } from "@/client/features/traffic/AiTrafficTab";
import { RequireTrafficSite } from "@/client/features/traffic/TrafficShell";
import { trafficViewInput } from "@/client/features/traffic/queries";

export const Route = createFileRoute("/_app/p/$projectId/traffic/ai")({
  component: TrafficRoute,
});

function TrafficRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <RequireTrafficSite projectId={projectId}>
      <AiTrafficTab
        projectId={projectId}
        input={trafficViewInput(projectId, search)}
      />
    </RequireTrafficSite>
  );
}
