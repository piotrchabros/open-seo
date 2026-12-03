import { groupBy, sortBy, unique } from "remeda";
import { Badge } from "@/client/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { cardTableClass } from "@/client/features/dashboard/cardParts";
import { formatDay, METRIC_LABELS } from "./labels";
import type { ActionDetail } from "./queries";

type Baseline = NonNullable<ActionDetail["baseline"]>;
type BaselineValue = Baseline["values"][number];

function formatValue({ metric, beforeValue }: BaselineValue) {
  if (beforeValue === null) return "no data";
  const text = beforeValue.toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
  return metric.startsWith("ai_") ? `${text}%` : text;
}

/** The values recorded when the action was done, one column per period. */
export function ActionBaseline({ baseline }: { baseline: Baseline }) {
  const { doneAt, searchFinalizedAt, values } = baseline;
  const periods = sortBy(unique(values.map((value) => value.weeks)), (w) => w);
  const rows = Object.entries(
    groupBy(values, (value) => `${value.metric}:${value.targetLabel}`),
  );
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        Recorded for the weeks before {formatDay(doneAt)}.
      </p>
      <Table className={cardTableClass}>
        <TableHeader>
          <TableRow>
            <TableHead>Target</TableHead>
            {periods.map((weeks) => (
              <TableHead key={weeks} className="text-right">
                {weeks} weeks
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(([key, group]) => (
            <TableRow key={key}>
              <TableCell className="w-full max-w-0">
                <span
                  className="block truncate"
                  title={group[0].targetLabel}
                  data-ph-mask
                >
                  {group[0].targetLabel}
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {METRIC_LABELS[group[0].metric]}
                  {group[0].metric.startsWith("gsc_") &&
                  searchFinalizedAt === null ? (
                    <Badge variant="outline">provisional</Badge>
                  ) : null}
                </span>
              </TableCell>
              {periods.map((weeks) => {
                const value = group.find((v) => v.weeks === weeks);
                return (
                  <TableCell
                    key={weeks}
                    className="text-right whitespace-nowrap tabular-nums"
                  >
                    {value ? formatValue(value) : "no data"}
                    {value && value.beforeSample !== null ? (
                      <span className="block text-xs text-muted-foreground">
                        n={value.beforeSample.toLocaleString()}
                      </span>
                    ) : null}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
