import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { formatCount } from "@/shared/format";
import { PAID_MONITORS, type MonitorType } from "@/types/schemas/monitoring";
import { MONITOR_LABELS, SKIP_REASON_LABELS, formatDateTime } from "../labels";
import {
  monitorRunCostQueryOptions,
  useRunMonitorNow,
  type MonitoringSchedule,
} from "../queries";

/** Tracker-driven monitors run from their own tracker pages. */
const formatUsd = (usd: number) =>
  usd.toLocaleString(undefined, { style: "currency", currency: "USD" });

const TRACKER_MONITORS: readonly MonitorType[] = [
  "rankings",
  "rankings_priority",
  "ai_visibility",
];

function RunNowDialog({
  projectId,
  monitor,
  onClose,
}: {
  projectId: string;
  monitor: MonitorType;
  onClose: () => void;
}) {
  const cost = useQuery(monitorRunCostQueryOptions(projectId, monitor));
  const run = useRunMonitorNow(projectId);
  const credits = cost.data?.credits ?? null;
  return (
    <ConfirmDialog
      title={`Run ${MONITOR_LABELS[monitor]} now?`}
      confirmLabel="Run now"
      pending={run.isPending || credits === null}
      onClose={onClose}
      onConfirm={() =>
        credits !== null &&
        run.mutate(
          { monitor, maxCostCredits: credits },
          {
            onSuccess: () => {
              toast.success("Run started.");
              onClose();
            },
          },
        )
      }
    >
      {credits === null
        ? "Estimating the cost…"
        : credits > 0
          ? `This run uses up to ${formatCount(credits)} credits.`
          : (cost.data?.usd ?? 0) > 0
            ? `This run costs about ${formatUsd(cost.data?.usd ?? 0)} on your DataForSEO account.`
            : "This run is free."}
    </ConfirmDialog>
  );
}

export function MonitorStatusList({
  projectId,
  schedules,
}: {
  projectId: string;
  schedules: MonitoringSchedule[];
}) {
  const [confirming, setConfirming] = useState<MonitorType | null>(null);
  const enabled = schedules.filter((s) => s.enabled);
  if (enabled.length === 0) {
    return <p className="text-sm text-muted-foreground">No monitors are on.</p>;
  }
  return (
    <div className="divide-y divide-border">
      {enabled.map((s) => (
        <div
          key={s.id}
          className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
        >
          <div className="min-w-0">
            <div className="font-medium">
              {MONITOR_LABELS[s.monitor]}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                {s.frequency === "daily" ? "Daily" : "Weekly"}
              </span>
              {s.baselineRunId ? (
                <Badge variant="success" className="ml-2">
                  Baseline collected
                </Badge>
              ) : null}
            </div>
            <div className="text-xs text-muted-foreground">
              Last success {formatDateTime(s.lastSuccessAt)} · Next check{" "}
              {formatDateTime(s.nextCheckAt)}
            </div>
            {s.lastSkipReason ? (
              <div className="text-xs text-warning-foreground dark:text-warning">
                {SKIP_REASON_LABELS[s.lastSkipReason]}
              </div>
            ) : null}
          </div>
          {TRACKER_MONITORS.includes(s.monitor) ? (
            <span className="text-xs text-muted-foreground">
              Runs with its tracker
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirming(s.monitor)}
            >
              Run now
              {PAID_MONITORS.includes(s.monitor) ? "…" : ""}
            </Button>
          )}
        </div>
      ))}
      {confirming ? (
        <RunNowDialog
          projectId={projectId}
          monitor={confirming}
          onClose={() => setConfirming(null)}
        />
      ) : null}
    </div>
  );
}
