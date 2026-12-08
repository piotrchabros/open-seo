import { createFileRoute } from "@tanstack/react-router";
import { MonitoringOverview } from "@/client/features/monitoring/MonitoringOverview";

export const Route = createFileRoute("/_app/p/$projectId/monitoring/")({
  component: OverviewRoute,
});

function OverviewRoute() {
  const { projectId } = Route.useParams();
  return <MonitoringOverview projectId={projectId} />;
}
