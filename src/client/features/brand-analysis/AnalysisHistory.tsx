import { Badge } from "@/client/components/ui/badge";
import { cn } from "cn";
import type {
  BrandAnalysisRunStatus,
  BrandAnalysisRunSummary,
} from "@/types/schemas/brandAnalysis";

const STATUS_VARIANTS = {
  queued: "secondary",
  running: "info",
  completed: "success",
  failed: "destructive",
} as const satisfies Record<BrandAnalysisRunStatus, string>;

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function AnalysisHistory({
  runs,
  selectedRunId,
  onSelect,
}: {
  runs: BrandAnalysisRunSummary[];
  selectedRunId: string | undefined;
  onSelect: (runId: string) => void;
}) {
  if (runs.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">Analysis history</h2>
      <ol className="space-y-2 border-l pl-4">
        {runs.map((run) => (
          <li key={run.id}>
            <button
              type="button"
              onClick={() => onSelect(run.id)}
              aria-current={run.id === selectedRunId ? "true" : undefined}
              className={cn(
                "w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50",
                run.id === selectedRunId && "border-primary bg-muted/40",
              )}
            >
              <span className="flex items-center gap-2">
                <span className="font-medium">{formatDate(run.createdAt)}</span>
                <Badge variant={STATUS_VARIANTS[run.status]}>
                  {run.status}
                </Badge>
              </span>
              <span className="block text-xs text-muted-foreground">
                {formatDate(run.windowStart)} – {formatDate(run.windowEnd)}
                {run.answersAnalysed !== null &&
                  ` · ${run.answersAnalysed} answers analysed`}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
