import { createFileRoute } from "@tanstack/react-router";
import { AlertsView } from "@/client/features/monitoring/alerts/AlertsView";
import { alertsSearchSchema } from "@/types/schemas/monitoring";

export const Route = createFileRoute("/_app/p/$projectId/monitoring/alerts")({
  validateSearch: alertsSearchSchema,
  component: AlertsRoute,
});

function AlertsRoute() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AlertsView
      projectId={projectId}
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
