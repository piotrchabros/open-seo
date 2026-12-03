import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { stringNullsLast } from "@/client/components/table/nullSafeSort";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { FilterSelect } from "@/client/features/growth-actions/FilterSelect";
import { memberName } from "@/client/features/growth-actions/labels";
import { assignableMembersQueryOptions } from "@/client/features/growth-actions/queries";
import {
  PLAN_STATUSES,
  type ContentPlanItem,
  type PlanStatus,
} from "@/types/schemas/contentPlan";
import { exportPlanCsv } from "./exportPlan";
import { PLAN_STATUS_LABELS } from "./labels";
import { useRemovePlanItem, useUpdatePlanItem } from "./planQueries";
import { WriteButton } from "./WriteButton";

const PAGE_SIZE = 50;
const UNASSIGNED = "unassigned";

export function PlanStatusBadge({ status }: { status: PlanStatus }) {
  return (
    <Badge
      variant={
        status === "published"
          ? "success"
          : status === "dropped"
            ? "outline"
            : "secondary"
      }
    >
      {PLAN_STATUS_LABELS[status]}
    </Badge>
  );
}

export function PlanAuthorCell({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentPlanItem;
}) {
  const members = useQuery(assignableMembersQueryOptions(projectId));
  const update = useUpdatePlanItem(projectId);
  const current = item.authorUserId;
  const items = [
    { value: UNASSIGNED, label: "Unassigned" },
    ...(members.data ?? []).map((m) => ({
      value: m.userId,
      label: m.name || m.email,
    })),
  ];
  // A former member must still render, or the select shows a raw id.
  if (current && !items.some((i) => i.value === current)) {
    items.push({ value: current, label: "Unknown member" });
  }
  return (
    <Select
      items={items}
      value={current ?? UNASSIGNED}
      disabled={!members.data || update.isPending}
      onValueChange={(value) => {
        if (value === null) return;
        const authorUserId = value === UNASSIGNED ? null : value;
        if (authorUserId !== current) {
          update.mutate({ planItemId: item.id, authorUserId });
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={`Author of ${item.topic}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function PlanDueDateCell({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentPlanItem;
}) {
  const update = useUpdatePlanItem(projectId);
  return (
    <Input
      type="date"
      // Remounts when the saved value changes; a failed save keeps the typed value.
      key={item.dueDate}
      defaultValue={item.dueDate}
      aria-label={`Due date of ${item.topic}`}
      className="h-7 w-36"
      // onChange fires for partial years, so commit on blur only.
      onBlur={(e) => {
        // A cleared or half-typed date must not be sent: a plan item always has one.
        if (e.target.validity.badInput || !e.target.value) return;
        if (e.target.value !== item.dueDate) {
          update.mutate({ planItemId: item.id, dueDate: e.target.value });
        }
      }}
    />
  );
}

/** Write or open the article, and take the topic out of the plan. */
export function PlanRowActions({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentPlanItem;
}) {
  const remove = useRemovePlanItem(projectId);
  return (
    <div className="flex items-center gap-2">
      <WriteButton
        projectId={projectId}
        actionId={item.actionId}
        contentItemId={item.contentItemId}
        status={item.status}
      />
      <Button
        size="sm"
        variant="ghost"
        pending={remove.isPending}
        onClick={() => remove.mutate(item.id)}
      >
        Remove
      </Button>
    </div>
  );
}

const columnHelper = createColumnHelper<ContentPlanItem>();

export function PlanTable({
  projectId,
  items,
}: {
  projectId: string;
  items: ContentPlanItem[];
}) {
  const members = useQuery(assignableMembersQueryOptions(projectId));
  const [text, setText] = useState("");
  const [status, setStatus] = useState<PlanStatus>();
  const [author, setAuthor] = useState<string>();
  const [sorting, setSorting] = useState<SortingState>([
    { id: "dueDate", desc: false },
  ]);
  const needle = text.trim().toLowerCase();

  const columns = useMemo(
    () => [
      columnHelper.accessor("topic", {
        header: ({ column }) => (
          <SortableHeader column={column} label="Topic" />
        ),
        sortingFn: stringNullsLast,
        cell: ({ getValue }) => (
          <p className="max-w-xs truncate font-medium" data-ph-mask>
            {getValue()}
          </p>
        ),
      }),
      columnHelper.display({
        id: "author",
        header: "Author",
        cell: ({ row }) => (
          <PlanAuthorCell projectId={projectId} item={row.original} />
        ),
      }),
      columnHelper.accessor("dueDate", {
        header: ({ column }) => (
          <SortableHeader column={column} label="Due date" />
        ),
        sortingFn: stringNullsLast,
        cell: ({ row }) => (
          <PlanDueDateCell projectId={projectId} item={row.original} />
        ),
      }),
      columnHelper.accessor("status", {
        header: ({ column }) => (
          <SortableHeader column={column} label="Status" />
        ),
        sortingFn: stringNullsLast,
        cell: ({ getValue }) => <PlanStatusBadge status={getValue()} />,
      }),
      columnHelper.display({
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <PlanRowActions projectId={projectId} item={row.original} />
        ),
      }),
    ],
    [projectId],
  );

  const authors = [...new Set(items.flatMap((i) => i.authorUserId ?? []))];
  const authorOptions = [
    { value: UNASSIGNED, label: "Unassigned" },
    ...authors.map((id) => ({
      value: id,
      label: memberName(members.data, id),
    })),
  ];

  // Stable between renders: the pagination reset loops on a new array.
  const rows = useMemo(
    () =>
      items.filter(
        (i) =>
          (!status || i.status === status) &&
          (!author ||
            (author === UNASSIGNED
              ? i.authorUserId === null
              : i.authorUserId === author)) &&
          (!needle || i.topic.toLowerCase().includes(needle)),
      ),
    [items, status, author, needle],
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
  const total = rows.length;

  return (
    <DataTable
      table={table}
      isFiltered={needle !== "" || !!(status || author)}
      onClearFilters={() => {
        setText("");
        setStatus(undefined);
        setAuthor(undefined);
      }}
      empty={{
        title: "No planned topics",
        description: "No topic of the plan matches these filters.",
      }}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              disabled={total === 0}
              onExport={() =>
                // Every filtered row in displayed order, not only this page.
                void exportPlanCsv(
                  table.getPrePaginationRowModel().rows.map((r) => r.original),
                  (id) => memberName(members.data, id),
                )
              }
            />
          }
        >
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search the plan"
            aria-label="Search the plan"
            className="w-56"
          />
          <FilterSelect
            label="All statuses"
            value={status}
            options={PLAN_STATUSES.map((value) => ({
              value,
              label: PLAN_STATUS_LABELS[value],
            }))}
            onChange={setStatus}
          />
          <FilterSelect
            label="All authors"
            value={author}
            options={authorOptions}
            onChange={setAuthor}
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
