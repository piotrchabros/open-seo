import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import {
  EVENT_LABELS,
  SEVERITY_LABELS,
  severityVariant,
} from "./alerts/incidentLabels";
import { AreaSection } from "./dashboard/AreaSection";
import { HealthScoreCard } from "./dashboard/HealthScoreCard";
import { BACKLINK_CHANGE_LABELS, formatDateTime } from "./labels";
import {
  monitoringSetupQueryOptions,
  projectDashboardQueryOptions,
  type ProjectDashboard,
} from "./queries";

export function MonitoringOverview({ projectId }: { projectId: string }) {
  const setup = useQuery(monitoringSetupQueryOptions(projectId));
  return (
    <QueryState query={setup} errorFallback="Monitoring could not load.">
      {(data) =>
        data.profile?.enabled ? (
          <ProjectDashboardView projectId={projectId} />
        ) : (
          <EmptyState
            title="Monitoring is off for this project"
            description="Pick the monitors, the people responsible and the priority pages. You see the monthly cost before anything starts."
            action={
              <Button
                nativeButton={false}
                render={
                  <Link
                    to="/p/$projectId/monitoring/settings"
                    params={{ projectId }}
                  />
                }
              >
                Set up monitoring
              </Button>
            }
          />
        )
      }
    </QueryState>
  );
}

/** The project monitoring dashboard (FR-070). */
function ProjectDashboardView({ projectId }: { projectId: string }) {
  const query = useQuery(projectDashboardQueryOptions(projectId));
  return (
    <QueryState query={query} errorFallback="The dashboard could not load.">
      {(data) => (
        <div className="space-y-4">
          <HealthScoreCard projectId={projectId} health={data.health} />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.areas.map((area) => (
              <AreaSection key={area.area} projectId={projectId} data={area} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <ActiveIncidents projectId={projectId} data={data} />
            <NextSteps projectId={projectId} data={data} />
          </div>
          <RecentChanges projectId={projectId} data={data} />
        </div>
      )}
    </QueryState>
  );
}

type Props = { projectId: string; data: ProjectDashboard };

function IncidentLink({
  projectId,
  incidentId,
  children,
  className = "underline-offset-4 hover:underline",
}: {
  projectId: string;
  incidentId: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      to="/p/$projectId/monitoring/alerts"
      params={{ projectId }}
      search={{ incident: `${projectId}:${incidentId}` }}
      className={className}
    >
      {children}
    </Link>
  );
}

function ActiveIncidents({ projectId, data }: Props) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Active incidents</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {data.incidents.length === 0 ? (
          <p className="text-muted-foreground">Nothing needs attention.</p>
        ) : (
          <ul className="space-y-2">
            {data.incidents.map((i) => (
              <li key={i.id} className="flex items-start gap-2">
                <Badge variant={severityVariant(i.severity)}>
                  {SEVERITY_LABELS[i.severity]}
                </Badge>
                <IncidentLink projectId={projectId} incidentId={i.id}>
                  {i.title}
                </IncidentLink>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function NextSteps({ projectId, data }: Props) {
  const { fixes, actions } = data.nextSteps;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Recommended next steps</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {fixes.length === 0 && actions.length === 0 ? (
          <p className="text-muted-foreground">No steps pending.</p>
        ) : null}
        {fixes.length ? (
          <ol className="list-decimal space-y-2 pl-5">
            {fixes.map((f) => (
              <li key={f.incidentId}>
                <IncidentLink
                  projectId={projectId}
                  incidentId={f.incidentId}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {f.title}
                </IncidentLink>
                <p className="text-muted-foreground">{f.suggestedFix}</p>
              </li>
            ))}
          </ol>
        ) : null}
        {actions.length ? (
          <div className="space-y-1">
            <h3 className="font-medium">Open Actions from incidents</h3>
            <ul className="space-y-1">
              {actions.map((a) => (
                <li key={a.actionId}>
                  <Link
                    to="/p/$projectId/actions"
                    params={{ projectId }}
                    search={{ tab: "tasks", actionId: a.actionId }}
                    className="underline underline-offset-4"
                  >
                    {a.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function RecentChanges({ projectId, data }: Props) {
  const { backlinkChanges, incidentEvents } = data.recent;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Recent changes</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm md:grid-cols-2">
        <section className="space-y-1">
          <h3 className="font-medium">Incidents</h3>
          {incidentEvents.length === 0 ? (
            <p className="text-muted-foreground">No incident activity yet.</p>
          ) : (
            <ul className="space-y-1">
              {incidentEvents.map((e) => (
                <li key={e.id}>
                  <span className="text-muted-foreground">
                    {formatDateTime(e.createdAt)} · {EVENT_LABELS[e.kind]}{" "}
                    ·{" "}
                  </span>
                  <IncidentLink projectId={projectId} incidentId={e.incidentId}>
                    {e.title}
                  </IncidentLink>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="space-y-1">
          <h3 className="font-medium">Backlinks</h3>
          {backlinkChanges.length === 0 ? (
            <p className="text-muted-foreground">No backlink changes yet.</p>
          ) : (
            <ul className="space-y-1">
              {backlinkChanges.map((c) => (
                <li key={c.id} className="break-all">
                  <span className="text-muted-foreground">
                    {formatDateTime(c.detectedAt)} ·{" "}
                    {BACKLINK_CHANGE_LABELS[c.kind]} ·{" "}
                  </span>
                  {c.domain ?? c.sourceUrl ?? "—"}
                </li>
              ))}
            </ul>
          )}
          <Link
            to="/p/$projectId/monitoring/backlinks"
            params={{ projectId }}
            className="inline-block underline underline-offset-4"
          >
            All backlink changes
          </Link>
        </section>
      </CardContent>
    </Card>
  );
}
