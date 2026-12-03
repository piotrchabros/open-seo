import { groupBy, sortBy } from "remeda";
import { useQuery } from "@tanstack/react-query";
import { QueryError } from "@/client/components/QueryState";
import { Badge } from "@/client/components/ui/badge";
import { Skeleton } from "@/client/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { cardTableClass } from "@/client/features/dashboard/cardParts";
import { ACTION_LABELS } from "@/types/schemas/growthActions";
import { CheckpointCell } from "./ImpactCheckpoint";
import { formatDay, METRIC_LABELS } from "./labels";
import { growthImpactQueryOptions, type ImpactRow } from "./queries";

const WEEKS = [2, 4, 8];

function Group({ rows }: { rows: ImpactRow[] }) {
  const [first] = rows;
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {first.supersededAt ? (
          <Badge variant="outline">Earlier completion</Badge>
        ) : null}
        Done {formatDay(first.doneAt)}. Values are compared with the weeks
        before that day.
      </p>
      <Table className={cardTableClass}>
        <TableHeader>
          <TableRow>
            <TableHead>Target</TableHead>
            {WEEKS.map((weeks) => (
              <TableHead key={weeks}>{weeks} weeks</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={`${row.metric ?? ""}:${row.targetKey}`}>
              <TableCell className="max-w-32 align-top">
                <span
                  className="block truncate"
                  title={row.targetLabel}
                  data-ph-mask
                >
                  {row.targetLabel}
                </span>
                <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  {row.metric ? METRIC_LABELS[row.metric] : null}
                  {row.provisional ? (
                    <Badge variant="outline">provisional</Badge>
                  ) : null}
                  {row.targetRemoved ? (
                    <Badge variant="warning">{ACTION_LABELS.removed}</Badge>
                  ) : null}
                </span>
              </TableCell>
              {WEEKS.map((weeks) => {
                const checkpoint = row.checkpoints.find(
                  (c) => c.weeks === weeks,
                );
                return (
                  <TableCell key={weeks} className="align-top">
                    {checkpoint ? (
                      <CheckpointCell row={row} checkpoint={checkpoint} />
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

/** The change after the action was done: current completion first, then earlier ones. */
export function ActionImpact({
  projectId,
  actionId,
}: {
  projectId: string;
  actionId: string;
}) {
  const query = useQuery(growthImpactQueryOptions(projectId, actionId));
  if (query.isPending) return <Skeleton className="h-24 w-full" />;
  if (query.isError) {
    return (
      <QueryError
        error={query.error}
        fallback="Could not load the change after the action."
        onRetry={() => void query.refetch()}
      />
    );
  }
  const { rows } = query.data;
  if (rows.length === 0) return null;

  // The current completion has no supersededAt and goes first.
  const groups = sortBy(
    Object.values(groupBy(rows, (row) => row.baselineId)),
    (group) => group[0].supersededAt !== null,
  );

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Change after the action</h3>
      <div className="max-h-96 space-y-4 overflow-y-auto">
        {groups.map((group) => (
          <Group key={group[0].baselineId} rows={group} />
        ))}
      </div>
    </section>
  );
}
