import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/client/components/ui/toggle-group";
import { AgencyTable } from "@/client/features/monitoring/agency/AgencyTable";
import { formatDateTime } from "@/client/features/monitoring/labels";
import { agencyDashboardQueryOptions } from "@/client/features/monitoring/queries";
import { pageHead } from "@/client/lib/pageHead";

const SORTS = {
  critical: "Critical incidents",
  health: "Health score",
  drop: "Largest drop",
} as const;

export const Route = createFileRoute("/_app/monitoring")({
  head: () => pageHead("Monitoring"),
  validateSearch: z.object({
    sort: z.enum(["critical", "health", "drop"]).catch("critical"),
  }),
  component: AgencyMonitoringPage,
});

function AgencyMonitoringPage() {
  const { sort } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = useQuery(agencyDashboardQueryOptions(sort));
  return (
    <div className="h-full overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <PageHeader
          title="Monitoring"
          description="Every monitored project in this organization."
          actions={
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link to="/monitoring/alerts" />}
            >
              All alerts
            </Button>
          }
        />
        <ToggleGroup
          value={[sort]}
          onValueChange={(next) => {
            const value = next[0];
            if (
              value === "critical" ||
              value === "health" ||
              value === "drop"
            ) {
              void navigate({ search: { sort: value }, replace: true });
            }
          }}
          aria-label="Sort projects"
        >
          {Object.entries(SORTS).map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} size="sm">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <QueryState query={query} errorFallback="Monitoring could not load.">
          {(data) =>
            data.rows.length === 0 ? (
              <EmptyState
                title="No project is monitored yet"
                description="Turn on monitoring in a project's Monitoring settings to see it here."
              />
            ) : (
              <div className="space-y-6">
                <AgencyTable rows={data.rows} />
                {data.recentlyResolved.length ? (
                  <section className="space-y-2">
                    <h2 className="text-sm font-medium">Recently resolved</h2>
                    <ul className="space-y-1 text-sm">
                      {data.recentlyResolved.map((i) => (
                        <li key={i.id}>
                          <span className="text-muted-foreground">
                            {formatDateTime(i.resolvedAt)} · {i.projectName}{" "}
                            ·{" "}
                          </span>
                          <Link
                            to="/p/$projectId/monitoring/alerts"
                            params={{ projectId: i.projectId }}
                            search={{ incident: `${i.projectId}:${i.id}` }}
                            className="underline-offset-4 hover:underline"
                          >
                            {i.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            )
          }
        </QueryState>
      </div>
    </div>
  );
}
