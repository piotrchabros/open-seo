import { Link } from "@tanstack/react-router";
import { Badge } from "@/client/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import {
  AREA_LABELS,
  METRIC_LABELS,
  formatDateTime,
  formatMetric,
} from "../labels";
import type { ProjectDashboard } from "../queries";

type AreaData = ProjectDashboard["areas"][number];

const formatDelta = (deltaPct: number | null) =>
  deltaPct === null
    ? null
    : `${deltaPct > 0 ? "+" : ""}${deltaPct.toFixed(1)}%`;

/** One area's key numbers, comparison, freshness and open incidents. */
export function AreaSection({
  projectId,
  data,
}: {
  projectId: string;
  data: AreaData;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {AREA_LABELS[data.area]}
          {data.state === "disabled" ? (
            <Badge variant="outline">Disabled</Badge>
          ) : data.state === "not_connected" ? (
            <Badge variant="warning">Not connected</Badge>
          ) : data.stale ? (
            <Badge variant="warning">No fresh measurement</Badge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {data.state === "disabled" ? (
          <p className="text-muted-foreground">
            No monitor watches this area.{" "}
            <Link
              to="/p/$projectId/monitoring/settings"
              params={{ projectId }}
              className="underline underline-offset-4"
            >
              Turn one on
            </Link>
          </p>
        ) : data.metrics.length === 0 ? (
          <p className="text-muted-foreground">
            Waiting for the first measurement.
          </p>
        ) : (
          <ul className="space-y-2">
            {data.metrics.map((m) => (
              <li key={m.metric} className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted-foreground">
                    {METRIC_LABELS[m.metric]?.label ?? m.metric}
                  </span>
                  <span className="font-medium">
                    {formatMetric(m.metric, m.value)}
                    {formatDelta(m.deltaPct) ? (
                      <span className="ml-1 text-xs text-muted-foreground">
                        {formatDelta(m.deltaPct)} vs{" "}
                        {formatMetric(m.metric, m.previous)}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span>Measured {formatDateTime(m.freshness)}</span>
                  {m.lowVolume ? <span>· Volume too low to alert</span> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.openIncidents > 0 ? (
          <Link
            to="/p/$projectId/monitoring/alerts"
            params={{ projectId }}
            search={{ area: data.area }}
            className="inline-block underline underline-offset-4"
          >
            {data.openIncidents} open{" "}
            {data.openIncidents === 1 ? "incident" : "incidents"}
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
