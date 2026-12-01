import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { QueryError } from "@/client/components/QueryState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { formatStartedAt } from "@/client/features/audit/shared";
import { useDebouncedDraft } from "@/client/hooks/useDebouncedDraft";
import { readinessAuditsInfiniteOptions } from "@/client/features/readiness/queries";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import type { ReadinessHistoryRow } from "@/types/schemas/readiness";

const EXPORT_ACTIONS: ExportFormat[] = ["csv", "json", "sheets"];

const columnHelper = createColumnHelper<ReadinessHistoryRow>();

function formatDuration(ms: number | null) {
  if (ms === null) return "—";
  return ms < 60_000
    ? `${Math.max(1, Math.round(ms / 1000))}s`
    : `${Math.round(ms / 60_000)}m`;
}

const columns = [
  columnHelper.accessor("createdAt", {
    header: ({ column }) => <SortableHeader column={column} label="Date" />,
    cell: ({ getValue }) => formatStartedAt(getValue()),
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <SortableHeader column={column} label="Status" />,
    cell: ({ getValue }) => <span className="capitalize">{getValue()}</span>,
  }),
  columnHelper.accessor("urlCount", {
    header: ({ column }) => <SortableHeader column={column} label="URLs" />,
  }),
  columnHelper.accessor("durationMs", {
    header: ({ column }) => <SortableHeader column={column} label="Duration" />,
    cell: ({ getValue }) => formatDuration(getValue()),
  }),
  columnHelper.accessor("passed", {
    header: ({ column }) => <SortableHeader column={column} label="Passed" />,
    cell: ({ row }) => `${row.original.passed}/${row.original.applicable}`,
  }),
];

function exportHistory(rows: ReadinessHistoryRow[], format: ExportFormat) {
  return exportRows({
    format,
    feature: "ai-readiness-history",
    headers: [
      "Date",
      "Status",
      "URLs",
      "Duration (ms)",
      "Passed",
      "Applicable",
    ],
    rows: rows.map((r) => [
      r.createdAt,
      r.status,
      r.urlCount,
      r.durationMs,
      r.passed,
      r.applicable,
    ]),
    filename: "ai-readiness-history",
  });
}

export function ReadinessHistory({
  projectId,
  selectedAuditId,
  onSelect,
}: {
  projectId: string;
  selectedAuditId?: string;
  onSelect: (id: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [search, setSearch] = useDebouncedDraft(url, (next) =>
    setUrl(next.trim()),
  );
  const query = useInfiniteQuery(
    readinessAuditsInfiniteOptions(projectId, url || undefined),
  );
  const history = useMemo(
    () => query.data?.pages.flatMap((page) => page.audits) ?? [],
    [query.data],
  );
  const [sorting, setSorting] = useState<SortingState>([
    { id: "createdAt", desc: true },
  ]);
  const table = useDataTable({
    data: history,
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
      error={
        query.isError ? (
          <QueryError
            error={query.error}
            fallback="Failed to load AI readiness history"
            onRetry={() => void query.refetch()}
            isRetrying={query.isFetching}
          />
        ) : undefined
      }
      empty={{ title: "No audits yet" }}
      isFiltered={url !== ""}
      onClearFilters={() => {
        setUrl("");
        setSearch("");
      }}
      onRowClick={(row) => onSelect(row.original.id)}
      activeRowId={selectedAuditId}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={EXPORT_ACTIONS}
              onExport={(format) => void exportHistory(history, format)}
            />
          }
        >
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by URL"
            aria-label="Search audits by URL"
            className="w-56"
          />
        </DataTableToolbar>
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
