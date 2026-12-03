import { useMemo, useState } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import {
  ACTION_LABELS,
  IMPACT_METRICS,
  MEASUREMENT_STATUSES,
  type ActionsSearch,
} from "@/types/schemas/growthActions";
import { FilterSelect } from "./FilterSelect";
import { CheckpointCell } from "./ImpactCheckpoint";
import {
  formatDay,
  MEASUREMENT_REASON_LABELS,
  MEASUREMENT_STATUS_LABELS,
  METRIC_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from "./labels";
import type { ImpactRow } from "./queries";

const CHECKPOINT_WEEKS = [2, 4, 8];
const STATUS_OPTIONS = MEASUREMENT_STATUSES.map((value) => ({
  value,
  label: MEASUREMENT_STATUS_LABELS[value],
}));
const METRIC_OPTIONS = IMPACT_METRICS.map((value) => ({
  value,
  label: METRIC_LABELS[value],
}));

const checkpointAt = (row: ImpactRow, weeks: number) =>
  row.checkpoints.find((checkpoint) => checkpoint.weeks === weeks);

export function ImpactTable({
  data,
  search,
  onSearchChange,
}: {
  data: ImpactRow[];
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  // The box keeps its own text, so a URL update never moves the cursor.
  const [query, setQuery] = useState(search.q ?? "");
  const { measurement, metric } = search;

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.filter(
      (row) =>
        (!metric || row.metric === metric) &&
        (!measurement ||
          row.checkpoints.some((c) => c.status === measurement)) &&
        (!needle ||
          `${row.actionTitle} ${row.targetLabel}`
            .toLowerCase()
            .includes(needle)),
    );
  }, [data, query, measurement, metric]);

  const columns = useMemo<ColumnDef<ImpactRow>[]>(
    () => [
      {
        accessorKey: "actionTitle",
        header: ({ column }) => (
          <SortableHeader column={column} label="Action" />
        ),
        cell: ({ row }) => (
          <div className="space-y-1">
            <p className="font-medium" data-ph-mask>
              {row.original.actionTitle}
            </p>
            {row.original.supersededAt ? (
              <Badge variant="outline">Earlier completion</Badge>
            ) : null}
          </div>
        ),
      },
      {
        id: "target",
        accessorFn: (row) => row.targetLabel,
        header: ({ column }) => (
          <SortableHeader column={column} label="Target" />
        ),
        cell: ({ row }) => (
          <div className="space-y-1">
            <p className="break-words" data-ph-mask>
              {row.original.targetLabel}
            </p>
            {row.original.metric ||
            row.original.provisional ||
            row.original.targetRemoved ? (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                {row.original.metric
                  ? METRIC_LABELS[row.original.metric]
                  : null}
                {row.original.provisional ? (
                  <Badge variant="outline">provisional</Badge>
                ) : null}
                {row.original.targetRemoved ? (
                  <Badge variant="warning">{ACTION_LABELS.removed}</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: "doneAt",
        header: ({ column }) => <SortableHeader column={column} label="Done" />,
        cell: ({ row }) => formatDay(row.original.doneAt),
      },
      ...CHECKPOINT_WEEKS.map(
        (weeks): ColumnDef<ImpactRow> => ({
          id: `weeks-${weeks}`,
          accessorFn: (row) => checkpointAt(row, weeks)?.change ?? undefined,
          // Rows without a change stay at the bottom in both directions.
          sortUndefined: "last",
          header: ({ column }) => (
            <SortableHeader column={column} label={`${weeks} weeks`} />
          ),
          cell: ({ row }) => {
            const checkpoint = checkpointAt(row.original, weeks);
            return checkpoint ? (
              <CheckpointCell row={row.original} checkpoint={checkpoint} />
            ) : null;
          },
        }),
      ),
    ],
    [],
  );

  const table = useDataTable({
    data: rows,
    columns,
    withSorting: true,
    withPagination: true,
    getRowId: (row) => `${row.baselineId}:${row.metric ?? ""}:${row.targetKey}`,
    initialState: {
      pagination: { pageIndex: 0, pageSize: 25 },
    },
  });

  const isFiltered = Boolean(query || measurement || metric);
  const clearFilters = () => {
    setQuery("");
    onSearchChange({ q: undefined, measurement: undefined, metric: undefined });
  };

  const onExport = (format: "csv") =>
    // Every filtered row, not the visible page. One line per checkpoint.
    exportRows({
      format,
      feature: "growth_impact",
      filename: "impact",
      headers: [
        "Action",
        "Type",
        "Action status",
        "Done",
        "Earlier completion",
        "Target",
        "Target removed",
        "Metric",
        "Weeks",
        "Status",
        "Reason",
        "Provisional",
        "Before from",
        "Before to",
        "After from",
        "After to",
        "Before value",
        "Before sample",
        "After value",
        "After sample",
        "Change",
      ],
      rows: table
        .getPrePaginationRowModel()
        .rows.flatMap(({ original: r }) =>
          r.checkpoints.map((c) => [
            r.actionTitle,
            TYPE_LABELS[r.actionType],
            STATUS_LABELS[r.actionStatus],
            r.doneAt.slice(0, 10),
            r.supersededAt ? "Yes" : "No",
            r.targetLabel,
            r.targetRemoved ? "Yes" : "No",
            r.metric ? METRIC_LABELS[r.metric] : null,
            c.weeks,
            MEASUREMENT_STATUS_LABELS[c.status],
            c.reason ? MEASUREMENT_REASON_LABELS[c.reason] : null,
            r.provisional ? "Yes" : "No",
            c.beforeFrom,
            c.beforeTo,
            c.afterFrom,
            c.afterTo,
            c.beforeValue,
            c.beforeSample,
            c.afterValue,
            c.afterSample,
            c.change,
          ]),
        ),
    });

  return (
    <DataTable
      table={table}
      isFiltered={isFiltered}
      onClearFilters={clearFilters}
      onRowClick={(row) => onSearchChange({ actionId: row.original.actionId })}
      empty={{
        title: "No values to compare yet",
        description:
          "Values appear here once an action with a linked prompt, page or keyword is done.",
      }}
      toolbar={
        <DataTableToolbar
          actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
        >
          <Input
            aria-label="Search impact"
            placeholder="Search actions and targets"
            className="w-56"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              onSearchChange({ q: event.target.value || undefined });
            }}
          />
          <FilterSelect
            label="All statuses"
            value={measurement}
            options={STATUS_OPTIONS}
            onChange={(next) => onSearchChange({ measurement: next })}
          />
          <FilterSelect
            label="All metrics"
            value={metric}
            options={METRIC_OPTIONS}
            onChange={(next) => onSearchChange({ metric: next })}
          />
          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </DataTableToolbar>
      }
      footer={
        table.getPrePaginationRowModel().rows.length > 25 ? (
          <TablePagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={25}
            totalCount={table.getPrePaginationRowModel().rows.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
          />
        ) : undefined
      }
    />
  );
}
