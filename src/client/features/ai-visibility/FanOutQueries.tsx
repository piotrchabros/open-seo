import { useMemo, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { toast } from "sonner";
import { EmptyState } from "@/client/components/EmptyState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { contentQueryKey } from "@/client/features/content/queries";
import { FilterSelect } from "@/client/features/growth-actions/FilterSelect";
import { formatDay } from "@/client/features/growth-actions/labels";
import { EngineLabel } from "@/client/features/ai-visibility/EngineLabel";
import {
  PromptDateRange,
  PromptRange,
  promptPeriod,
} from "@/client/features/ai-visibility/PromptDateRange";
import {
  aiTrackerQueryOptions,
  aiVisibilityKey,
} from "@/client/features/ai-visibility/shared";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { exportRows } from "@/client/lib/exportRows";
import { addFanOutQuery, getFanOutQueries } from "@/serverFunctions/fanOut";
import { AI_ENGINE_LABELS, type AiEngine } from "@/shared/ai-visibility";
import { aiEngineSchema } from "@/types/schemas/ai-visibility";
import type { FanOutCoverage, FanOutRow } from "@/types/schemas/fanOut";

const PAGE_SIZE = 50;
const ENGINES = aiEngineSchema.options.map((value) => ({
  value,
  label: AI_ENGINE_LABELS[value],
}));

const columnHelper = createColumnHelper<FanOutRow>();

const rowId = (row: FanOutRow) =>
  `${row.queryKey}|${row.promptId}|${row.engine}`;

function coverageText({ supported, answered, collected }: FanOutCoverage) {
  if (!supported) return "This engine does not provide queries";
  if (answered === 0) return "No answers in this period";
  if (collected === 0) return `Not collected (0 of ${answered} answers)`;
  return `${collected} of ${answered} answers`;
}

function TopicCell({
  projectId,
  row,
  adding,
  onAdd,
}: {
  projectId: string;
  row: FanOutRow;
  adding: boolean;
  onAdd: (row: FanOutRow) => void;
}) {
  if (!row.topic) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={adding}
        onClick={() => onAdd(row)}
      >
        {adding ? "Adding..." : "Add to plan"}
      </Button>
    );
  }
  return (
    <Link
      to="/p/$projectId/content"
      params={{ projectId }}
      search={{ tab: "topics" }}
      className="text-sm underline-offset-2 hover:underline"
      data-ph-mask
    >
      {row.topic.status === "rejected"
        ? "In a rejected topic"
        : `In topic ${row.topic.name}`}
    </Link>
  );
}

function exportFanOut(rows: FanOutRow[]) {
  return exportRows({
    format: "csv",
    feature: "fan-out-queries",
    filename: "fan-out-queries",
    headers: [
      "Query",
      "Prompt",
      "Engine",
      "Answers",
      "Last date",
      "Topic",
      "Topic status",
    ],
    rows: rows.map((row) => [
      row.query,
      row.prompt,
      AI_ENGINE_LABELS[row.engine],
      row.answers,
      row.lastSeenAt.slice(0, 10),
      row.topic?.name ?? null,
      row.topic?.status ?? null,
    ]),
  });
}

function FanOutTable({
  projectId,
  rows,
  filtered,
  onClearFilters,
}: {
  projectId: string;
  rows: FanOutRow[];
  filtered: boolean;
  onClearFilters: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "answers", desc: true },
  ]);
  const add = useMutation({
    mutationFn: (row: FanOutRow) =>
      addFanOutQuery({ data: { projectId, query: row.query } }),
    onSuccess: ({ alreadyAdded }) =>
      toast.success(
        alreadyAdded
          ? "Already in a content topic"
          : "Added to a content topic",
      ),
    onError: (error) =>
      toast.error(
        getErrorCode(error) === "CONFLICT"
          ? "Topics are being built. Try again when the build is done."
          : getStandardErrorMessage(error, "Could not add this query."),
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: [...aiVisibilityKey(projectId), "results", "fanOut"],
      });
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
    },
  });
  const addingKey = add.isPending ? add.variables.queryKey : null;

  const columns = [
    columnHelper.accessor("query", {
      header: ({ column }) => <SortableHeader column={column} label="Query" />,
      cell: ({ getValue }) => (
        <span className="block max-w-sm whitespace-normal" data-ph-mask>
          {getValue()}
        </span>
      ),
    }),
    columnHelper.accessor("prompt", {
      header: "Prompt",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span
          className="block max-w-xs truncate text-muted-foreground"
          data-ph-mask
        >
          {getValue()}
        </span>
      ),
    }),
    columnHelper.accessor("engine", {
      header: "Engine",
      enableSorting: false,
      cell: ({ getValue }) => <EngineLabel engine={getValue()} />,
    }),
    columnHelper.accessor("answers", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Answers" />
      ),
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue()}</span>
      ),
    }),
    columnHelper.accessor("lastSeenAt", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Last date" />
      ),
      cell: ({ getValue }) => (
        <span className="whitespace-nowrap">{formatDay(getValue())}</span>
      ),
    }),
    columnHelper.display({
      id: "action",
      header: "",
      cell: ({ row }) => (
        <TopicCell
          projectId={projectId}
          row={row.original}
          adding={addingKey === row.original.queryKey}
          onAdd={(r) => add.mutate(r)}
        />
      ),
    }),
  ];

  const needle = text.trim().toLowerCase();
  // Stable between renders: the pagination reset loops on a new array.
  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          !needle || `${r.query}\n${r.prompt}`.toLowerCase().includes(needle),
      ),
    [rows, needle],
  );
  const table = useDataTable({
    data: shown,
    columns,
    getRowId: rowId,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
    withPagination: true,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });

  return (
    <DataTable
      table={table}
      isFiltered={needle !== "" || filtered}
      onClearFilters={() => {
        setText("");
        onClearFilters();
      }}
      empty={{
        title: "No queries",
        description: "No collected queries match these filters.",
      }}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              disabled={shown.length === 0}
              onExport={() =>
                // Every filtered row in displayed order, not only this page.
                void exportFanOut(
                  table.getPrePaginationRowModel().rows.map((r) => r.original),
                )
              }
            />
          }
        >
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search queries"
            aria-label="Search queries"
            className="w-56"
          />
        </DataTableToolbar>
      }
      footer={
        shown.length > PAGE_SIZE ? (
          <TablePagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={PAGE_SIZE}
            totalCount={shown.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
          />
        ) : undefined
      }
    />
  );
}

export function FanOutQueries({ projectId }: { projectId: string }) {
  const [period, setPeriod] = useState(() => promptPeriod());
  const [engine, setEngine] = useState<AiEngine>();
  const [promptId, setPromptId] = useState<string>();
  const trackerQuery = useQuery(aiTrackerQueryOptions(projectId));

  const all = period.preset === PromptRange.All;
  const validPeriod =
    all || (!!period.start && !!period.end && period.start <= period.end);
  const from = all ? undefined : period.start;
  const to = all ? undefined : period.end;
  const fanOutQuery = useQuery({
    queryKey: [
      ...aiVisibilityKey(projectId),
      "results",
      "fanOut",
      { from, to, engine, promptId },
    ],
    queryFn: () =>
      getFanOutQueries({ data: { projectId, from, to, engine, promptId } }),
    enabled: validPeriod,
    placeholderData: keepPreviousData,
  });

  const prompts = (trackerQuery.data?.prompts ?? []).map((p) => ({
    value: p.id,
    label: p.text,
  }));

  return (
    <>
      <PageHeader
        title="Fan-out Queries"
        description="The searches AI engines ran behind the answers to your tracked prompts."
      />
      <DataTableToolbar>
        <PromptDateRange value={period} onChange={setPeriod} />
        <FilterSelect
          label="All engines"
          value={engine}
          options={ENGINES}
          onChange={setEngine}
        />
        <FilterSelect
          label="All prompts"
          value={promptId}
          options={prompts}
          onChange={setPromptId}
        />
      </DataTableToolbar>
      <QueryState
        query={fanOutQuery}
        errorFallback="Could not load fan-out queries."
      >
        {({ coverage, rows, collectionStartedAt }) => (
          <>
            <div className="space-y-1 text-sm">
              <ul className="flex flex-wrap gap-x-6 gap-y-1">
                {coverage.map((c) => (
                  <li key={c.engine} className="flex gap-2">
                    <EngineLabel engine={c.engine} />
                    <span className="text-muted-foreground">
                      {coverageText(c)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                {collectionStartedAt
                  ? `Collection started ${formatDay(collectionStartedAt)}`
                  : "Not collected yet"}
              </p>
            </div>
            {rows.length === 0 && !collectionStartedAt ? (
              <EmptyState
                title="No fan-out queries collected yet"
                description="Queries appear after your next tracking run."
              />
            ) : (
              <FanOutTable
                projectId={projectId}
                rows={rows}
                filtered={!!(engine || promptId)}
                onClearFilters={() => {
                  setEngine(undefined);
                  setPromptId(undefined);
                }}
              />
            )}
          </>
        )}
      </QueryState>
    </>
  );
}
