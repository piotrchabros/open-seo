import { Link } from "@tanstack/react-router";
import { ExportMenu } from "@/client/components/ExportMenu";
import { EmptyState } from "@/client/components/EmptyState";
import { exportRows } from "@/client/lib/exportRows";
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

  const exportCsv = () =>
    exportRows({
      format: "csv",
      feature: "ai_visibility_movers",
      filename: `ai-visibility-movers-${movers.current?.from}-${movers.current?.to}`,
      headers: ["Prompt", "Topic", "Before %", "After %", "Change"],
      rows: movers.movers.map((m) => [
        m.text,
        m.topic,
        m.before,
        m.after,
        m.delta,
      ]),
    });

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <ExportMenu actions={["csv"]} onExport={() => void exportCsv()} />
      </div>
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
    </div>
  );
}
