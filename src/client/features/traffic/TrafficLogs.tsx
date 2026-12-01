import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { QueryError } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import {
  DataTableTabs,
  DataTableToolbar,
} from "@/client/components/table/DataTableToolbar";
import {
  numericNullsLast,
  stringNullsLast,
} from "@/client/components/table/nullSafeSort";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { TabsTrigger } from "@/client/components/ui/tabs";
import { exportRows } from "@/client/lib/exportRows";
import type { TrafficViewInput } from "@/types/schemas/traffic";
import {
  formatCount,
  trafficLogsInfiniteOptions,
  trafficSetupQueryOptions,
  type TrafficLogRow,
} from "./queries";

const ALL = "all";
const STATUS_TABS = [
  { value: ALL, label: "All", statusClass: undefined },
  { value: "2", label: "2xx", statusClass: 2 },
  { value: "3", label: "3xx", statusClass: 3 },
  { value: "4", label: "4xx", statusClass: 4 },
  { value: "5", label: "5xx", statusClass: 5 },
] as const;

const columnHelper = createColumnHelper<TrafficLogRow>();

const columns = [
  columnHelper.accessor("ts", {
    header: ({ column }) => <SortableHeader column={column} label="Time" />,
    cell: ({ getValue }) => (
      <span className="whitespace-nowrap">
        {new Date(getValue()).toLocaleString()}
      </span>
    ),
  }),
  columnHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Bot" />,
    cell: ({ row }) => (
      <div>
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{row.original.operator}</p>
      </div>
    ),
  }),
  columnHelper.accessor("verified", {
    header: "Verified",
    cell: ({ getValue, row }) =>
      getValue() ? (
        <Badge variant="success">Verified</Badge>
      ) : row.original.unverifiable ? (
        <Badge variant="secondary">Unverifiable</Badge>
      ) : (
        <Badge variant="outline">Unverified</Badge>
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
    header: ({ column }) => (
      <SortableHeader column={column} label="Redirect to" />
    ),
    sortingFn: stringNullsLast,
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue() ?? "—"}
      </span>
    ),
  }),
  columnHelper.accessor("responseMs", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Response (ms)" />
    ),
    sortingFn: numericNullsLast,
    cell: ({ getValue }) => getValue() ?? "—",
  }),
];

function exportLogs(rows: TrafficLogRow[]) {
  return exportRows({
    format: "csv",
    feature: "ai-traffic",
    headers: [
      "Time",
      "Bot",
      "Operator",
      "Verified",
      "Path",
      "Status",
      "Redirect to",
      "Response (ms)",
    ],
    rows: rows.map((r) => [
      r.ts,
      r.name,
      r.operator,
      r.verified ? "yes" : r.unverifiable ? "unverifiable" : "no",
      r.path,
      r.status,
      r.redirectTo,
      r.responseMs,
    ]),
    filename: "traffic-logs",
  });
}

/** The raw hit log, newest first, including hits that failed verification. */
export function TrafficLogs({
  projectId,
  input,
}: {
  projectId: string;
  input: TrafficViewInput;
}) {
  const [statusTab, setStatusTab] = useState(ALL);
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const setup = useQuery(trafficSetupQueryOptions(projectId));
  const lastHitAt = setup.data?.connected ? setup.data.lastHitAt : null;
  const query = useInfiniteQuery(
    trafficLogsInfiniteOptions({
      ...input,
      projectId,
      statusClass: STATUS_TABS.find((tab) => tab.value === statusTab)
        ?.statusClass,
    }),
  );
  const needle = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const loaded = query.data?.pages.flatMap((page) => page.rows) ?? [];
    return needle
      ? loaded.filter((r) =>
          [r.path, r.name, r.operator, r.botId].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
      : loaded;
  }, [query.data, needle]);
  const loadedCount = query.data?.pages.reduce(
    (sum, page) => sum + page.rows.length,
    0,
  );
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  return (
    <DataTable
      table={table}
      isLoading={query.isPending}
      isFiltered={statusTab !== ALL || needle !== ""}
      onClearFilters={() => {
        setStatusTab(ALL);
        setSearch("");
      }}
      error={
        query.isError ? (
          <QueryError
            error={query.error}
            fallback="Couldn't load the traffic log."
            onRetry={() => void query.refetch()}
            isRetrying={query.isFetching}
          />
        ) : undefined
      }
      empty={{
        title: "No hits in this range",
        description: "Raw hits are kept for 30 days.",
      }}
      toolbar={
        <>
          <DataTableTabs
            value={statusTab}
            onValueChange={setStatusTab}
            actions={
              <ExportMenu
                actions={["csv"]}
                onExport={() => void exportLogs(rows)}
              />
            }
            description={
              lastHitAt || query.hasNextPage ? (
                <>
                  {lastHitAt
                    ? `Latest hit received ${new Date(lastHitAt).toLocaleString()}.`
                    : null}
                  {query.hasNextPage
                    ? ` Search, sort and export cover the ${formatCount(loadedCount ?? 0)} loaded hits. Load more to include older ones.`
                    : null}
                </>
              ) : undefined
            }
          >
            {STATUS_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </DataTableTabs>
          <DataTableToolbar>
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter loaded hits by path or bot"
              aria-label="Filter loaded hits by path or bot"
              className="h-8 w-56"
            />
          </DataTableToolbar>
        </>
      }
      footer={
        query.hasNextPage ? (
          <div className="flex justify-center border-t border-border p-3">
            <Button
              variant="outline"
              size="sm"
              pending={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        ) : undefined
      }
    />
  );
}
