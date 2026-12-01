import { createFileRoute } from "@tanstack/react-router";
import { TrafficSettings } from "@/client/features/traffic/TrafficSettings";

export const Route = createFileRoute("/_app/p/$projectId/traffic/settings")({
  component: TrafficSettingsRoute,
});

function TrafficSettingsRoute() {
  const { projectId } = Route.useParams();
  return <TrafficSettings projectId={projectId} />;
}
