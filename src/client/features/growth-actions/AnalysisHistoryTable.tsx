import { useMemo } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { providerCost } from "@/client/features/ai-visibility/shared";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { exportRows } from "@/client/lib/exportRows";
import { isHostedClientAuthMode } from "@/lib/auth-mode";
import { creditsForProviderUsd } from "@/shared/billing";
import { ANALYSIS_SOURCE_INFO } from "@/shared/growth-analysis-sources";
import type { GrowthAnalysisHistoryRow } from "@/types/schemas/growthAnalysis";
import {
  ANALYSIS_PARTIAL_LABELS,
  ANALYSIS_SKIP_LABELS,
  ANALYSIS_STATUS_LABELS,
} from "./labels";

const PAGE_SIZE = 25;

const usedLabels = (row: GrowthAnalysisHistoryRow) =>
  row.sourcesUsed.map((source) => ANALYSIS_SOURCE_INFO[source].label);

const formatStarted = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

function reasonText(row: GrowthAnalysisHistoryRow) {
  if (row.skipReason) return ANALYSIS_SKIP_LABELS[row.skipReason];
  if (row.partialReason) return ANALYSIS_PARTIAL_LABELS[row.partialReason];
  return row.error ? getStandardErrorMessage(new Error(row.error)) : null;
}

export function AnalysisHistoryTable({
  history,
  activeId,
  onOpen,
}: {
  history: GrowthAnalysisHistoryRow[];
  activeId: string;
  onOpen: (analysisId: string) => void;
}) {
  const columns = useMemo<ColumnDef<GrowthAnalysisHistoryRow>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: ({ column }) => <SortableHeader column={column} label="Date" />,
        cell: ({ row }) => (
          <Button
            variant="link"
            size="xs"
            className="h-auto px-0"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(row.original.id);
            }}
          >
            {formatStarted(row.original.createdAt)}
          </Button>
        ),
      },
      {
        id: "status",
        accessorFn: (row) => ANALYSIS_STATUS_LABELS[row.status],
        header: ({ column }) => (
          <SortableHeader column={column} label="Status" />
        ),
        cell: ({ row }) => {
          const reason = reasonText(row.original);
          return (
            <div className="space-y-1">
              <Badge variant="secondary">
                {ANALYSIS_STATUS_LABELS[row.original.status]}
              </Badge>
              {reason ? (
                <p className="text-xs text-muted-foreground">{reason}</p>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "actualCostUsd",
        header: ({ column }) => <SortableHeader column={column} label="Cost" />,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {providerCost(row.original.actualCostUsd)}
          </span>
        ),
      },
      {
        id: "dataUsed",
        enableSorting: false,
        header: "Data used",
        cell: ({ row }) =>
          row.original.sourcesUsed.length > 0 ? (
            usedLabels(row.original).join(", ")
          ) : (
            <span className="text-muted-foreground">No data</span>
          ),
      },
    ],
    [onOpen],
  );

  const table = useDataTable({
    data: history,
    columns,
    withSorting: true,
    withPagination: true,
    getRowId: (row) => row.id,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });

  const onExport = (format: "csv") => {
    const hosted = isHostedClientAuthMode();
    const cost = (usd: number) => (hosted ? creditsForProviderUsd(usd) : usd);
    // Every row, not the visible page.
    return exportRows({
      format,
      feature: "growth_analysis_history",
      filename: "analysis-history",
      headers: [
        "Started",
        "Completed",
        "Trigger",
        "Status",
        "Reason",
        hosted ? "Cost credits" : "Cost USD",
        hosted ? "Estimate credits" : "Estimate USD",
        "Data used",
      ],
      rows: table
        .getPrePaginationRowModel()
        .rows.map(({ original: r }) => [
          r.createdAt,
          r.completedAt,
          r.trigger,
          ANALYSIS_STATUS_LABELS[r.status],
          reasonText(r),
          cost(r.actualCostUsd),
          cost(r.estimatedCostUsd),
          r.sourcesUsed.length > 0 ? usedLabels(r).join(", ") : null,
        ]),
    });
  };

  return (
    <DataTable
      table={table}
      onRowClick={(row) => onOpen(row.original.id)}
      activeRowId={activeId}
      empty={{ title: "No analyses yet" }}
      toolbar={
        <DataTableToolbar
          actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
        />
      }
      footer={
        history.length > PAGE_SIZE ? (
          <TablePagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={PAGE_SIZE}
            totalCount={history.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
          />
        ) : undefined
      }
    />
  );
}
