import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createColumnHelper } from "@tanstack/react-table";
import { QueryError } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableTabs } from "@/client/components/table/DataTableToolbar";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { TabsTrigger } from "@/client/components/ui/tabs";
import type { TrafficViewInput } from "@/types/schemas/traffic";
import { trafficLogsInfiniteOptions, type TrafficLogRow } from "./queries";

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
    header: "Time",
    cell: ({ getValue }) => (
      <span className="whitespace-nowrap">
        {new Date(getValue()).toLocaleString()}
      </span>
    ),
  }),
  columnHelper.accessor("name", {
    header: "Bot",
    cell: ({ row }) => (
      <div>
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{row.original.operator}</p>
      </div>
    ),
  }),
  columnHelper.accessor("verified", {
    header: "Verified",
    cell: ({ getValue }) =>
      getValue() ? (
        <Badge variant="success">Verified</Badge>
      ) : (
        <Badge variant="outline">Unverified</Badge>
      ),
  }),
  columnHelper.accessor("path", {
    header: "Path",
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue()}
      </span>
    ),
  }),
  columnHelper.accessor("status", { header: "Status" }),
  columnHelper.accessor("redirectTo", {
    header: "Redirect to",
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue() ?? "—"}
      </span>
    ),
  }),
  columnHelper.accessor("responseMs", {
    header: "Response (ms)",
    cell: ({ getValue }) => getValue() ?? "—",
  }),
];

/** The raw hit log, newest first, including hits that failed verification. */
export function TrafficLogs({
  projectId,
  input,
}: {
  projectId: string;
  input: TrafficViewInput;
}) {
  const [statusTab, setStatusTab] = useState(ALL);
  const query = useInfiniteQuery(
    trafficLogsInfiniteOptions({
      ...input,
      projectId,
      statusClass: STATUS_TABS.find((tab) => tab.value === statusTab)
        ?.statusClass,
    }),
  );
  const rows = useMemo(
    () => query.data?.pages.flatMap((page) => page.rows) ?? [],
    [query.data],
  );
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
  });

  return (
    <DataTable
      table={table}
      isLoading={query.isPending}
      isFiltered={statusTab !== ALL}
      onClearFilters={() => setStatusTab(ALL)}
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
        <DataTableTabs value={statusTab} onValueChange={setStatusTab}>
          {STATUS_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </DataTableTabs>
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
