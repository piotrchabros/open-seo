import { createFileRoute } from "@tanstack/react-router";
import { SeoCrawlersTab } from "@/client/features/traffic/SeoCrawlersTab";
import { RequireTrafficSite } from "@/client/features/traffic/TrafficShell";
import { trafficViewInput } from "@/client/features/traffic/queries";

export const Route = createFileRoute("/_app/p/$projectId/traffic/seo")({
  component: TrafficRoute,
});

function TrafficRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <RequireTrafficSite projectId={projectId}>
      <SeoCrawlersTab
        projectId={projectId}
        input={trafficViewInput(projectId, search)}
      />
    </RequireTrafficSite>
  );
}
