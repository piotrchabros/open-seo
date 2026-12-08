import { createFileRoute, Outlet } from "@tanstack/react-router";
import { NavTab, NavTabs } from "@/client/components/NavTabs";
import { PageHeader } from "@/client/components/PageHeader";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { monitoringSetupQueryOptions } from "@/client/features/monitoring/queries";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";

export const Route = createFileRoute("/_app/p/$projectId/monitoring")({
  head: () => pageHead("Monitoring"),
  loader: ({ params }) => {
    void queryClient.prefetchQuery(
      monitoringSetupQueryOptions(params.projectId),
    );
  },
  component: MonitoringLayout,
});

const TABS = [
  { to: "/p/$projectId/monitoring" as const, label: "Overview", exact: true },
  { to: "/p/$projectId/monitoring/alerts" as const, label: "Alerts" },
  {
    to: "/p/$projectId/monitoring/backlinks" as const,
    label: "Backlink changes",
  },
  { to: "/p/$projectId/monitoring/settings" as const, label: "Settings" },
];

function MonitoringLayout() {
  const { projectId } = Route.useParams();
  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <PageHeader
            title="SEO monitoring"
            description="Recurring checks, alerts when something important breaks, and the history of each problem."
          />
          <NavTabs label="Monitoring sections">
            {TABS.map((tab) => (
              <NavTab
                key={tab.to}
                to={tab.to}
                params={{ projectId }}
                activeOptions={{ exact: tab.exact ?? false }}
              >
                {tab.label}
              </NavTab>
            ))}
          </NavTabs>
          <Outlet />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
