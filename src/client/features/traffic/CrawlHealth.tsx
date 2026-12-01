import { useMemo, useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import {
  DataTableTabs,
  DataTableToolbar,
} from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import { TabsTrigger } from "@/client/components/ui/tabs";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { StatCard } from "./TrafficShell";
import {
  formatCount,
  formatDay,
  formatPercent,
  type CrawlHealthData,
} from "./queries";

type Problem = CrawlHealthData["problems"][number];
type StatusClass = 2 | 3 | 4 | 5;

const CLASSES: { value: StatusClass; label: string }[] = [
  { value: 2, label: "2xx" },
  { value: 3, label: "3xx" },
  { value: 4, label: "4xx" },
  { value: 5, label: "5xx" },
];
const PROBLEM_TABS = CLASSES.filter((c) => c.value !== 2);
const EXPORT_ACTIONS: ExportFormat[] = ["csv"];

const columnHelper = createColumnHelper<Problem>();
const columns = [
  columnHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Bot" />,
    cell: ({ row }) => (
      <div>
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{row.original.operator}</p>
      </div>
    ),
  }),
  columnHelper.accessor("path", {
    header: ({ column }) => <SortableHeader column={column} label="Path" />,
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue()}
      </span>
    ),
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <SortableHeader column={column} label="Status" />,
  }),
  columnHelper.accessor("redirectTo", {
    header: "Redirects to",
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue() ?? "—"}
      </span>
    ),
  }),
  columnHelper.accessor("hits", {
    header: ({ column }) => <SortableHeader column={column} label="Visits" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  columnHelper.accessor("avgMs", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Avg response" />
    ),
    cell: ({ getValue }) => {
      const ms = getValue();
      return ms === null ? "—" : `${Math.round(ms)} ms`;
    },
  }),
  columnHelper.accessor("lastSeen", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Last seen" />
    ),
    cell: ({ getValue }) => formatDay(getValue().slice(0, 10)),
  }),
];

function exportProblems(
  problems: Problem[],
  format: ExportFormat,
  exportName: string,
) {
  return exportRows({
    format,
    feature: "ai-traffic",
    headers: [
      "Bot",
      "Operator",
      "Path",
      "Status",
      "Redirects to",
      "Visits",
      "Avg response (ms)",
      "Last seen",
    ],
    rows: problems.map((p) => [
      p.name,
      p.operator,
      p.path,
      p.status,
      p.redirectTo,
      p.hits,
      p.avgMs === null ? null : Math.round(p.avgMs),
      p.lastSeen,
    ]),
    filename: exportName,
  });
}

/** Status-class counters and rates, plus the URLs that returned 3xx/4xx/5xx. */
export function CrawlHealth({
  health,
  exportName,
}: {
  health: CrawlHealthData;
  exportName: string;
}) {
  const [tab, setTab] = useState<StatusClass>(4);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      health.problems.filter(
        (p) =>
          Math.floor(p.status / 100) === tab &&
          (needle === "" ||
            [p.path, p.name, p.operator, p.botId].some((field) =>
              field.toLowerCase().includes(needle),
            )),
      ),
    [health.problems, tab, needle],
  );
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => `${row.botId}:${row.path}:${row.status}`,
    withSorting: true,
  });

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">Crawl health</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {CLASSES.map(({ value, label }) => {
          const warning =
            value === 2 ? null : health.warnings[`${value}xx` as const];
          return (
            <StatCard
              key={value}
              label={label}
              value={formatCount(health.counts[value])}
              note={
                <span className="inline-flex items-center gap-2">
                  {formatPercent(health.rates[value])} of visits
                  {warning === null ? null : (
                    <Badge variant={warning ? "warning" : "success"}>
                      {warning ? "Warning" : "OK"}
                    </Badge>
                  )}
                </span>
              }
            />
          );
        })}
      </div>
      <DataTable
        table={table}
        empty={{
          title: `No ${tab}xx responses`,
          description: "Bots didn't hit any URLs with this status.",
        }}
        isFiltered={needle !== ""}
        onClearFilters={() => setQuery("")}
        toolbar={
          <>
            <DataTableTabs
              description="Problem URLs come from raw hits, which are kept for 30 days. Longer ranges list only the last 30 days."
              value={String(tab)}
              onValueChange={(value) => {
                const next = PROBLEM_TABS.find(
                  (c) => String(c.value) === value,
                );
                if (next) setTab(next.value);
              }}
              actions={
                <ExportMenu
                  actions={EXPORT_ACTIONS}
                  onExport={(format) =>
                    void exportProblems(rows, format, exportName)
                  }
                />
              }
            >
              {PROBLEM_TABS.map((c) => (
                <TabsTrigger key={c.value} value={String(c.value)}>
                  {c.label}
                </TabsTrigger>
              ))}
            </DataTableTabs>
            <DataTableToolbar>
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by path or bot"
                aria-label="Filter problem URLs by path or bot"
                className="h-8 w-56"
              />
            </DataTableToolbar>
          </>
        }
      />
    </section>
  );
}
