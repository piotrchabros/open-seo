import { Link } from "@tanstack/react-router";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import { AREAS } from "@/types/schemas/monitoring";
import { AREA_LABELS } from "../labels";
import type { ProjectDashboard } from "../queries";

const BAND_LABELS = {
  "very good": "Very good",
  good: "Good",
  "needs attention": "Needs attention",
  poor: "Poor",
} as const;

const scoreTone = (score: number) =>
  score >= 80
    ? "text-success"
    : score >= 60
      ? "text-foreground"
      : score >= 50
        ? "text-warning-foreground dark:text-warning"
        : "text-destructive";

/** SEO Health Score with its area breakdown and cap reason (FR-080). */
export function HealthScoreCard({
  projectId,
  health,
}: {
  projectId: string;
  health: ProjectDashboard["health"];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>SEO Health Score</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {health.score === null ? (
          <p className="text-sm text-muted-foreground">
            No area is measured yet. Turn on a monitor to get a score.
          </p>
        ) : (
          <div className="flex items-baseline gap-3">
            <span
              className={`text-4xl font-semibold ${scoreTone(health.score)}`}
            >
              {health.score}
            </span>
            <span className="text-sm text-muted-foreground">
              / 100 · {health.band ? BAND_LABELS[health.band] : ""}
            </span>
          </div>
        )}
        {health.capIncident ? (
          <p className="text-sm">
            Capped at 59 by a critical incident on a key page:{" "}
            <Link
              to="/p/$projectId/monitoring/alerts"
              params={{ projectId }}
              search={{ incident: `${projectId}:${health.capIncident.id}` }}
              className="underline underline-offset-4"
            >
              {health.capIncident.title}
            </Link>
          </p>
        ) : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          {AREAS.map((area) => (
            <div key={area} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{AREA_LABELS[area]}</dt>
              <dd>{health.areas[area] ?? "Not measured"}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
