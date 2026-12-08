import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/client/components/PageHeader";
import { AlertsView } from "@/client/features/monitoring/alerts/AlertsView";
import { projectsQueryOptions } from "@/client/features/projects/projectQueries";
import { pageHead } from "@/client/lib/pageHead";
import { alertsSearchSchema } from "@/types/schemas/monitoring";

export const Route = createFileRoute("/_app/monitoring_/alerts")({
  head: () => pageHead("Alerts"),
  validateSearch: alertsSearchSchema,
  component: AlertCenterPage,
});

function AlertCenterPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const projects = useQuery(projectsQueryOptions());
  return (
    <div className="h-full overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <PageHeader
          title="Alerts"
          description="Incidents across all monitored projects in this organization."
        />
        <AlertsView
          search={search}
          projects={projects.data?.map((p) => ({ id: p.id, name: p.name }))}
          onSearch={(next) => void navigate({ search: next, replace: true })}
        />
      </div>
    </div>
  );
}
