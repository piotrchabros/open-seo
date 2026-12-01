import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { QueryState } from "@/client/components/QueryState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { formatStartedAt } from "@/client/features/audit/shared";
import { readinessAuditsQueryOptions } from "@/client/features/readiness/queries";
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
  const query = useQuery(readinessAuditsQueryOptions(projectId));
  return (
    <QueryState
      query={query}
      errorFallback="Failed to load AI readiness history"
    >
      {(history) => (
        <HistoryTable
          history={history}
          selectedAuditId={selectedAuditId}
          onSelect={onSelect}
        />
      )}
    </QueryState>
  );
}

function HistoryTable({
  history,
  selectedAuditId,
  onSelect,
}: {
  history: ReadinessHistoryRow[];
  selectedAuditId?: string;
  onSelect: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "createdAt", desc: true },
  ]);
  const needle = search.trim().toLowerCase();
  const rows = needle
    ? history.filter((row) =>
        row.urls.some((url) => url.toLowerCase().includes(needle)),
      )
    : history;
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
      empty={{ title: "No audits yet" }}
      isFiltered={needle !== ""}
      onClearFilters={() => setSearch("")}
      onRowClick={(row) => onSelect(row.original.id)}
      activeRowId={selectedAuditId}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={EXPORT_ACTIONS}
              onExport={(format) => void exportHistory(rows, format)}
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
    />
  );
}
