import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Skeleton } from "@/client/components/ui/skeleton";
import { formatCount } from "@/shared/format";
import type { CostDraft } from "@/types/schemas/monitoring";
import { MONITOR_LABELS } from "../labels";
import { monitoringCostQueryOptions, type MonitoringCost } from "../queries";

const money = (usd: number) =>
  usd.toLocaleString(undefined, { style: "currency", currency: "USD" });

/**
 * Monthly cost of the draft, refetched whenever the draft changes. The parent
 * enables Confirm only when `onEstimate` reports the current draft's figure.
 */
export function CostPreview({
  projectId,
  draft,
  limit,
  onEstimate,
}: {
  projectId: string;
  draft: CostDraft;
  limit: number | null;
  onEstimate: (estimate: MonitoringCost | null) => void;
}) {
  const query = useQuery(monitoringCostQueryOptions(projectId, draft));
  const current = query.isPlaceholderData ? null : (query.data ?? null);
  useEffect(() => onEstimate(current), [current, onEstimate]);

  if (query.isPending) return <Skeleton className="h-32 w-full" />;
  if (query.isError || !query.data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          The monthly cost could not be estimated. Try again.
        </AlertDescription>
      </Alert>
    );
  }
  const estimate = query.data;
  const overLimit =
    estimate.hosted && limit !== null && estimate.totalMonthlyCredits > limit;
  const paid = estimate.perMonitor.filter(
    (m) => m.monthlyCredits > 0 || m.monthlyUsd > 0,
  );
  return (
    <div className="space-y-3" aria-busy={query.isFetching}>
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">Monitor</th>
            <th className="py-1 text-right font-medium">
              {estimate.hosted ? "Credits / month" : "Provider cost / month"}
            </th>
          </tr>
        </thead>
        <tbody>
          {estimate.perMonitor.map((m) => (
            <tr key={m.type} className="border-t border-border">
              <td className="py-1.5">
                <div>{MONITOR_LABELS[m.type]}</div>
                {m.note ? (
                  <div className="text-xs text-muted-foreground">{m.note}</div>
                ) : null}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {estimate.hosted
                  ? m.monthlyCredits > 0
                    ? formatCount(m.monthlyCredits)
                    : "Free"
                  : m.monthlyUsd > 0
                    ? money(m.monthlyUsd)
                    : "Free"}
              </td>
            </tr>
          ))}
          <tr className="border-t border-border font-medium">
            <td className="py-1.5">Total</td>
            <td className="py-1.5 text-right tabular-nums">
              {estimate.hosted
                ? `${formatCount(estimate.totalMonthlyCredits)} credits`
                : money(estimate.totalMonthlyUsd)}
            </td>
          </tr>
        </tbody>
      </table>
      {!estimate.hosted ? (
        <p className="text-xs text-muted-foreground">
          Self-hosted: this is what your own DataForSEO account is charged.
        </p>
      ) : null}
      {overLimit ? (
        <Alert variant="destructive">
          <AlertDescription>
            {`The total is above this project's limit of ${formatCount(limit)} credits. Raise the limit or turn off ${paid
              .map((m) => MONITOR_LABELS[m.type])
              .join(", ")}.`}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
