import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import type { AiVisibilityMovers } from "@/shared/ai-visibility-metrics";

export function BiggestMovers({
  projectId,
  movers,
}: {
  projectId: string;
  movers: AiVisibilityMovers;
}) {
  if (!movers.eligible && movers.reason === "no_previous_runs") {
    return (
      <EmptyState
        variant="plain"
        title="No finished runs in the previous period."
        description={
          movers.previous
            ? `Biggest changes compare this range with ${movers.previous.from} to ${movers.previous.to}. Pick a range with tracked runs before it.`
            : "Pick a range with tracked runs before it."
        }
      />
    );
  }
  if (!movers.eligible) {
    return (
      <EmptyState
        variant="plain"
        title="Both periods need at least 7 days."
        description="Pick a longer date range to compare it with the period before."
      />
    );
  }
  if (movers.movers.length === 0) {
    return (
      <EmptyState
        variant="plain"
        title="No prompt changed between these periods."
      />
    );
  }

  return (
    <ul className="divide-y">
      {movers.movers.map((mover) => (
        <li
          key={mover.promptId}
          className="flex items-center justify-between gap-4 py-2 text-sm"
        >
          <Link
            to="/p/$projectId/ai-visibility/prompts/$promptId"
            params={{ projectId, promptId: mover.promptId }}
            className="min-w-0 truncate underline-offset-2 hover:underline"
            data-ph-mask
          >
            {mover.text}
          </Link>
          <span className="shrink-0 tabular-nums">
            <span className="text-muted-foreground">
              {mover.before}% to {mover.after}%
            </span>{" "}
            <span
              className={
                mover.delta > 0
                  ? "font-medium text-success"
                  : "font-medium text-destructive"
              }
            >
              {mover.delta > 0 ? "+" : ""}
              {mover.delta}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
