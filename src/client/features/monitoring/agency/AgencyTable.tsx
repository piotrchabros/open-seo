import { Link } from "@tanstack/react-router";
import { Badge } from "@/client/components/ui/badge";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { MONITOR_LABELS } from "../labels";
import type { AgencyDashboard } from "../queries";

type Row = AgencyDashboard["rows"][number];

/**
 * Monitored projects of the organization (FR-071). Projects without a fresh
 * measurement are grouped last so a quiet table never hides a stalled monitor.
 */
export function AgencyTable({ rows }: { rows: Row[] }) {
  const fresh = rows.filter((r) => r.staleMonitors.length === 0);
  const stale = rows.filter((r) => r.staleMonitors.length > 0);
  const total = (pick: (r: Row) => number) =>
    rows.reduce((sum, r) => sum + pick(r), 0);
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead className="text-right">Health</TableHead>
            <TableHead className="text-right">Critical</TableHead>
            <TableHead className="text-right">Warnings</TableHead>
            <TableHead className="text-right">Largest drop (7d)</TableHead>
            <TableHead className="text-right">Lost domains (7d)</TableHead>
            <TableHead className="text-right">Rank alerts (7d)</TableHead>
            <TableHead className="text-right">
              Credits used / projected
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fresh.map((row) => (
            <AgencyRow key={row.projectId} row={row} />
          ))}
          {stale.length ? (
            <TableRow>
              <TableCell
                colSpan={8}
                className="bg-muted/40 text-xs font-medium"
              >
                No fresh measurement
              </TableCell>
            </TableRow>
          ) : null}
          {stale.map((row) => (
            <AgencyRow key={row.projectId} row={row} />
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={7}>Total this month</TableCell>
            <TableCell className="text-right">
              {total((r) => r.creditsUsedMonth)} /{" "}
              {total((r) => r.creditsProjectedMonth)}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </TableCard>
  );
}

function AgencyRow({ row }: { row: Row }) {
  return (
    <TableRow>
      <TableCell>
        <Link
          to="/p/$projectId/monitoring"
          params={{ projectId: row.projectId }}
          className="font-medium underline-offset-4 hover:underline"
        >
          {row.name}
        </Link>
        {row.staleMonitors.length ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {row.staleMonitors.map((m) => (
              <Badge key={m} variant="warning" size="sm">
                {MONITOR_LABELS[m]}
              </Badge>
            ))}
          </div>
        ) : null}
      </TableCell>
      <TableCell className="text-right">{row.score ?? "—"}</TableCell>
      <TableCell className="text-right">
        {row.criticalOpen ? (
          <Badge variant="destructive">{row.criticalOpen}</Badge>
        ) : (
          0
        )}
      </TableCell>
      <TableCell className="text-right">{row.warningOpen}</TableCell>
      <TableCell className="text-right">
        {row.largestDrop ? `−${row.largestDrop}` : "—"}
      </TableCell>
      <TableCell className="text-right">{row.lostDomains7d}</TableCell>
      <TableCell className="text-right">{row.rankDrops7d}</TableCell>
      <TableCell className="text-right">
        {row.creditsUsedMonth} / {row.creditsProjectedMonth}
      </TableCell>
    </TableRow>
  );
}
