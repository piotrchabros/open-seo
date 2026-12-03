import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import {
  numericNullsLast,
  stringNullsLast,
} from "@/client/components/table/nullSafeSort";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Input } from "@/client/components/ui/input";
import { Badge } from "@/client/components/ui/badge";
import {
  GROWTH_ACTION_STATUSES,
  GROWTH_ACTION_TYPES,
  OPPORTUNITY_LEVELS,
  type ActionsSearch,
  type GrowthActionStatus,
} from "@/types/schemas/growthActions";
import { exportActions } from "./exportActions";
import { FilterSelect } from "./FilterSelect";
import { OPPORTUNITY_LABELS, STATUS_LABELS, TYPE_LABELS } from "./labels";
import { AssigneeCell, DueDateCell, StatusCell } from "./TaskCells";
import {
  assignableMembersQueryOptions,
  type ActionList,
  type ActionRow,
} from "./queries";

const PAGE_SIZE = 50;
const UNASSIGNED = "unassigned";
// Proposed belongs to Review. Dismissed stays so a person can reopen.
const TASK_STATUSES: GrowthActionStatus[] = [
  "open",
  "in_progress",
  "done",
  "measured",
  "dismissed",
  "no_longer_applies",
];
const OPPORTUNITY_RANK = { high: 3, medium: 2, low: 1 };

const columnHelper = createColumnHelper<ActionRow>();

export function TasksTable({
  projectId,
  list,
  isRefreshing,
  search,
  onSearchChange,
}: {
  projectId: string;
  list: ActionList;
  isRefreshing: boolean;
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  const members = useQuery(assignableMembersQueryOptions(projectId)).data;
  const [text, setText] = useState(search.q ?? "");
  const [sorting, setSorting] = useState<SortingState>([]);

  const { type, status, opportunity, assignee } = search;
  const needle = text.trim().toLowerCase();
  // Stable between renders: the pagination reset loops on a new array.
  const rows = useMemo(
    () =>
      list.actions.filter(
        (a) =>
          (!type || a.type === type) &&
          (!status || a.status === status) &&
          (!opportunity || a.opportunity === opportunity) &&
          (!assignee ||
            (assignee === UNASSIGNED
              ? a.assigneeUserId === null
              : a.assigneeUserId === assignee)) &&
          (!needle ||
            [a.title, a.theme, a.reason].some((v) =>
              v.toLowerCase().includes(needle),
            )),
      ),
    [list.actions, type, status, opportunity, assignee, needle],
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("title", {
        header: ({ column }) => (
          <SortableHeader column={column} label="Action" />
        ),
        sortingFn: stringNullsLast,
        cell: ({ row }) => (
          <div className="max-w-md" data-ph-mask>
            <p className="truncate font-medium">{row.original.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              {TYPE_LABELS[row.original.type]} · {row.original.theme}
            </p>
            {row.original.labels.length > 0 || row.original.smallSample ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {row.original.labels.map((label) => (
                  <Badge key={label} variant="outline">
                    {label}
                  </Badge>
                ))}
                {row.original.smallSample ? (
                  <Badge variant="outline">Small sample</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        ),
      }),
      columnHelper.accessor((a) => GROWTH_ACTION_STATUSES.indexOf(a.status), {
        id: "status",
        header: ({ column }) => (
          <SortableHeader column={column} label="Status" />
        ),
        sortingFn: numericNullsLast,
        cell: ({ row }) => (
          <StatusCell projectId={projectId} action={row.original} />
        ),
      }),
      columnHelper.accessor((a) => OPPORTUNITY_RANK[a.opportunity], {
        id: "opportunity",
        header: ({ column }) => (
          <SortableHeader column={column} label="Opportunity" />
        ),
        sortingFn: numericNullsLast,
        cell: ({ row }) => OPPORTUNITY_LABELS[row.original.opportunity],
      }),
      columnHelper.accessor("assigneeUserId", {
        header: "Assignee",
        enableSorting: false,
        cell: ({ row }) => (
          <AssigneeCell projectId={projectId} action={row.original} />
        ),
      }),
      columnHelper.accessor("dueDate", {
        header: ({ column }) => <SortableHeader column={column} label="Due" />,
        sortingFn: stringNullsLast,
        cell: ({ row }) => (
          <DueDateCell projectId={projectId} action={row.original} />
        ),
      }),
    ],
    [projectId],
  );

  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
    withPagination: true,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });

  const isFiltered =
    needle !== "" || !!(type || status || opportunity || assignee);
  const total = table.getPrePaginationRowModel().rows.length;

  return (
    <DataTable
      table={table}
      isRefreshing={isRefreshing}
      isFiltered={isFiltered}
      onClearFilters={() => {
        setText("");
        onSearchChange({
          q: undefined,
          type: undefined,
          status: undefined,
          opportunity: undefined,
          assignee: undefined,
        });
      }}
      empty={{
        title: "No tasks yet",
        description: "Keep an action in Review to start working on it.",
      }}
      activeRowId={search.actionId}
      onRowClick={(row) => onSearchChange({ actionId: row.original.id })}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              disabled={total === 0}
              onExport={() =>
                // Every filtered row in displayed order, not only this page.
                void exportActions(
                  table.getPrePaginationRowModel().rows.map((r) => r.original),
                  members,
                )
              }
            />
          }
        >
          <Input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              onSearchChange({ q: e.target.value.trim() || undefined });
            }}
            placeholder="Search actions"
            aria-label="Search actions"
            className="w-56"
          />
          <FilterSelect
            label="All types"
            value={type}
            options={GROWTH_ACTION_TYPES.map((v) => ({
              value: v,
              label: TYPE_LABELS[v],
            }))}
            onChange={(next) => onSearchChange({ type: next })}
          />
          <FilterSelect
            label="All statuses"
            value={status}
            options={TASK_STATUSES.map((v) => ({
              value: v,
              label: STATUS_LABELS[v],
            }))}
            onChange={(next) => onSearchChange({ status: next })}
          />
          <FilterSelect
            label="Any opportunity"
            value={opportunity}
            options={OPPORTUNITY_LEVELS.map((v) => ({
              value: v,
              label: OPPORTUNITY_LABELS[v],
            }))}
            onChange={(next) => onSearchChange({ opportunity: next })}
          />
          <FilterSelect
            label="Anyone"
            value={assignee}
            options={[
              { value: UNASSIGNED, label: "Unassigned" },
              ...(members ?? []).map((m) => ({
                value: m.userId,
                label: m.name || m.email,
              })),
            ]}
            onChange={(next) => onSearchChange({ assignee: next })}
          />
        </DataTableToolbar>
      }
      footer={
        total > PAGE_SIZE ? (
          <TablePagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={PAGE_SIZE}
            totalCount={total}
            onPageChange={(page) => table.setPageIndex(page - 1)}
          />
        ) : undefined
      }
    />
  );
}
