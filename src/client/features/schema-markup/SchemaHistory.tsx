import { useMemo, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { QueryError } from "@/client/components/QueryState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { formatStartedAt } from "@/client/features/audit/shared";
import { useDebouncedDraft } from "@/client/hooks/useDebouncedDraft";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { startSchemaCheck } from "@/serverFunctions/schema";
import {
  SCHEMA_PAGE_STATUSES,
  type SchemaCheckView,
  type SchemaOverviewFilters,
  type SchemaPageStatus,
} from "@/types/schemas/schemaMarkup";
import { schemaChecksInfiniteOptions, schemaQueryKey } from "./queries";

const EXPORT_ACTIONS: ExportFormat[] = ["csv", "json", "sheets"];
const ALL = "all";

const STATUS_LABELS: Record<SchemaPageStatus, string> = {
  ok: "OK",
  has_issues: "Has issues",
  no_schema: "No schema",
  unreachable: "Unreachable",
  pending: "Checking…",
};

type HistoryRow = {
  id: string;
  url: string;
  domain: string;
  checkedAt: string;
  status: SchemaPageStatus;
  types: string[];
  critical: number;
  recommended: number;
  parseErrors: number;
  error: string | null;
};

const columnHelper = createColumnHelper<HistoryRow>();

function toRows(history: SchemaCheckView[]): HistoryRow[] {
  return history.flatMap((check) =>
    check.pages.map((page) => ({
      id: page.id,
      url: page.url,
      domain: check.domain,
      checkedAt: check.createdAt,
      status: page.status,
      types: page.types,
      critical: page.issues.filter((i) => i.severity === "critical").length,
      recommended: page.issues.filter((i) => i.severity === "recommended")
        .length,
      parseErrors: page.issues.filter((i) => i.severity === "parse_error")
        .length,
      error: page.error,
    })),
  );
}

function issueText(row: HistoryRow) {
  const parts = [
    row.critical > 0 ? `${row.critical} critical` : null,
    row.recommended > 0 ? `${row.recommended} recommended` : null,
    row.parseErrors > 0 ? `${row.parseErrors} parse` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "—";
}

function exportHistory(rows: HistoryRow[], format: ExportFormat) {
  return exportRows({
    format,
    feature: "schema-history",
    headers: [
      "URL",
      "Site",
      "Checked",
      "Result",
      "Types",
      "Critical",
      "Recommended",
      "Parse errors",
      "Error",
    ],
    rows: rows.map((r) => [
      r.url,
      r.domain,
      r.checkedAt,
      r.status,
      r.types.join(", "),
      r.critical,
      r.recommended,
      r.parseErrors,
      r.error,
    ]),
    filename: "schema-history",
  });
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={options}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={label} className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SchemaHistory({
  projectId,
  filters,
  onFiltersChange,
}: {
  projectId: string;
  filters: SchemaOverviewFilters;
  onFiltersChange: (filters: SchemaOverviewFilters) => void;
}) {
  const queryClient = useQueryClient();
  const query = useInfiniteQuery(
    schemaChecksInfiniteOptions(projectId, filters),
  );
  const [search, setSearch] = useDebouncedDraft(filters.url ?? "", (next) =>
    onFiltersChange({ ...filters, url: next.trim() || undefined }),
  );
  const [sorting, setSorting] = useState<SortingState>([
    { id: "checkedAt", desc: true },
  ]);

  const recheckMutation = useMutation({
    mutationFn: (url: string) =>
      startSchemaCheck({ data: { projectId, mode: "page", url } }),
    onSuccess: () => {
      toast.success("Check started");
      return queryClient.invalidateQueries({
        queryKey: schemaQueryKey(projectId),
      });
    },
    onError: (error) =>
      toast.error(getStandardErrorMessage(error, "Could not start the check.")),
  });

  const columns = [
    columnHelper.accessor("url", {
      header: ({ column }) => <SortableHeader column={column} label="Page" />,
      cell: ({ getValue }) => (
        <span className="block max-w-xs truncate text-xs">{getValue()}</span>
      ),
    }),
    columnHelper.accessor("domain", {
      header: ({ column }) => <SortableHeader column={column} label="Site" />,
    }),
    columnHelper.accessor("checkedAt", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Checked" />
      ),
      cell: ({ getValue }) => formatStartedAt(getValue()),
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <SortableHeader column={column} label="Result" />,
      cell: ({ row }) =>
        row.original.status === "unreachable" && row.original.error
          ? `Unreachable: ${row.original.error}`
          : STATUS_LABELS[row.original.status],
    }),
    columnHelper.accessor((row) => row.types.join(", "), {
      id: "types",
      header: "Types found",
      enableSorting: false,
      cell: ({ getValue }) => getValue() || "—",
    }),
    columnHelper.display({
      id: "issues",
      header: "Issues",
      cell: ({ row }) => issueText(row.original),
    }),
    columnHelper.display({
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <RowActionsMenu label={`Actions for ${row.original.url}`}>
            <DropdownMenuItem
              disabled={recheckMutation.isPending}
              onClick={() => recheckMutation.mutate(row.original.url)}
            >
              <RefreshCw />
              Check again
            </DropdownMenuItem>
          </RowActionsMenu>
        </div>
      ),
    }),
  ];

  const allRows = useMemo(
    () => toRows(query.data?.pages.flatMap((page) => page.checks) ?? []),
    [query.data],
  );
  const table = useDataTable({
    data: allRows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  // Type options come from what is loaded, plus the active filter so it stays selectable.
  const types = [
    ...new Set([...allRows.flatMap((r) => r.types), filters.type]),
  ].filter((type): type is string => Boolean(type));
  const grouped = sorting[0]?.id === "domain";
  const isFiltered =
    filters.url !== undefined ||
    filters.result !== undefined ||
    filters.type !== undefined;

  return (
    <DataTable
      table={table}
      isLoading={query.isPending}
      error={
        query.isError ? (
          <QueryError
            error={query.error}
            fallback="Couldn't load the check history."
            onRetry={() => void query.refetch()}
            isRetrying={query.isFetching}
          />
        ) : undefined
      }
      empty={{ title: "No pages checked yet" }}
      isFiltered={isFiltered}
      onClearFilters={() => {
        onFiltersChange({});
      }}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={EXPORT_ACTIONS}
              onExport={(format) => void exportHistory(allRows, format)}
            />
          }
        >
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by URL"
            aria-label="Search checked pages by URL"
            className="w-56"
          />
          <FilterSelect
            label="Result"
            value={filters.result ?? ALL}
            options={[
              { value: ALL, label: "All results" },
              ...SCHEMA_PAGE_STATUSES.filter(
                (status) => status !== "pending",
              ).map((status) => ({
                value: status,
                label: STATUS_LABELS[status],
              })),
            ]}
            onChange={(next) =>
              onFiltersChange({
                ...filters,
                result: SCHEMA_PAGE_STATUSES.find((s) => s === next),
              })
            }
          />
          <FilterSelect
            label="Schema type"
            value={filters.type ?? ALL}
            options={[
              { value: ALL, label: "All types" },
              ...types.map((type) => ({ value: type, label: type })),
            ]}
            onChange={(next) =>
              onFiltersChange({
                ...filters,
                type: next === ALL ? undefined : next,
              })
            }
          />
          <Button
            variant="outline"
            size="sm"
            aria-pressed={grouped}
            onClick={() =>
              setSorting(
                grouped
                  ? [{ id: "checkedAt", desc: true }]
                  : [
                      { id: "domain", desc: false },
                      { id: "checkedAt", desc: true },
                    ],
              )
            }
          >
            Group by site
          </Button>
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
