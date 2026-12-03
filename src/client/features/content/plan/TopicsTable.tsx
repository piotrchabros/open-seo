import { useMemo, useState } from "react";
import {
  createColumnHelper,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import { firstBy } from "remeda";
import { ExportMenu } from "@/client/components/ExportMenu";
import {
  DataTable,
  makeSelectionColumn,
  useDataTable,
  useSelectionAnchor,
} from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import {
  numericNullsLast,
  stringNullsLast,
} from "@/client/components/table/nullSafeSort";
import {
  TableBulkActionBar,
  TableBulkActionButton,
} from "@/client/components/table/TableBulkActionBar";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Check } from "lucide-react";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import { FilterSelect } from "@/client/features/growth-actions/FilterSelect";
import { formatDay } from "@/client/features/growth-actions/labels";
import { INTENT_LABELS } from "@/client/features/keywords/components/IntentBadge";
import {
  CONTENT_TOPIC_STATUSES,
  KEYWORD_INTENTS,
  KEYWORD_SOURCES,
  MAX_ACCEPT_TOPICS,
  TOPIC_RECOMMENDATIONS,
  type ContentTopicStatus,
  type KeywordSource,
  type TopicRecommendation,
} from "@/types/schemas/contentPlan";
import { exportTopicsCsv } from "./exportTopics";
import { useAcceptTopics } from "./planQueries";
import {
  NO_DATA,
  PLAN_STATUS_LABELS,
  REASON_LABELS,
  RECOMMENDATION_LABELS,
  SOURCE_LABELS,
  TOPIC_STATUS_LABELS,
  topicIntentLabel,
  type TopicRow,
} from "./labels";

const PAGE_SIZE = 50;
// The list leaves out merged topics.
const STATUSES = CONTENT_TOPIC_STATUSES.filter((s) => s !== "merged");

type Filters = {
  status?: ContentTopicStatus;
  recommendation?: TopicRecommendation;
  intent?: (typeof KEYWORD_INTENTS)[number];
  source?: KeywordSource;
};

const toOptions = <T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
) => values.map((value) => ({ value, label: labels[value] }));

const columnHelper = createColumnHelper<TopicRow>();

const noData = <span className="text-muted-foreground italic">{NO_DATA}</span>;

/** The newest date of each demand source. */
function sourceDates(topic: TopicRow) {
  return KEYWORD_SOURCES.flatMap((source) => {
    const newest = firstBy(
      topic.sources.filter((s) => s.source === source),
      [(s) => s.collectedAt, "desc"],
    );
    return newest ? [newest] : [];
  });
}

const columns = [
  columnHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Topic" />,
    sortingFn: stringNullsLast,
    cell: ({ row: { original: topic } }) => (
      <div className="max-w-xs">
        <p className="truncate font-medium" data-ph-mask>
          {topic.name}
        </p>
        <p className="truncate text-xs text-muted-foreground" data-ph-mask>
          Main keyword: {topic.mainKeyword ?? "none"} · {topic.keywordCount}{" "}
          {topic.keywordCount === 1 ? "keyword" : "keywords"}
        </p>
        <div className="mt-1 flex flex-wrap gap-1 empty:hidden">
          {topic.status !== "active" ? (
            <Badge variant="secondary">
              {TOPIC_STATUS_LABELS[topic.status]}
            </Badge>
          ) : null}
          {topic.plan ? (
            <Badge variant="info">
              {PLAN_STATUS_LABELS[topic.plan.status]}, due{" "}
              {formatDay(topic.plan.dueDate)}
            </Badge>
          ) : null}
          {topic.pinned ? <Badge variant="outline">Pinned</Badge> : null}
          {topic.cannibalized ? (
            <Badge variant="warning">Pages compete</Badge>
          ) : null}
        </div>
      </div>
    ),
  }),
  // An unscored topic is stored with 0, which is not a score.
  columnHelper.accessor(
    (t) => (t.reasonKey === "not_scored" ? null : t.score),
    {
      id: "score",
      header: ({ column }) => <SortableHeader column={column} label="Score" />,
      sortingFn: numericNullsLast,
      cell: ({ getValue }) => getValue() ?? noData,
    },
  ),
  columnHelper.accessor("recommendation", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Recommendation" />
    ),
    sortingFn: stringNullsLast,
    cell: ({ row: { original: topic } }) => (
      <div className="max-w-52 whitespace-normal">
        {topic.reasonKey === "not_scored"
          ? null
          : RECOMMENDATION_LABELS[topic.recommendation]}
        <p className="text-xs text-muted-foreground">
          {REASON_LABELS[topic.reasonKey]}
        </p>
      </div>
    ),
  }),
  columnHelper.accessor("volume", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Estimated volume" />
    ),
    sortingFn: numericNullsLast,
    cell: ({ row: { original: topic } }) => (
      <div className="tabular-nums">
        {topic.volume === null ? noData : `~${topic.volume.toLocaleString()}`}
        {topic.keywordsWithoutVolume > 0 ? (
          <p className="text-xs text-muted-foreground">
            {topic.keywordsWithoutVolume} without data
          </p>
        ) : null}
        {topic.volumeFetchedAt ? (
          <p className="text-xs text-muted-foreground">
            {formatDay(topic.volumeFetchedAt)}
          </p>
        ) : null}
      </div>
    ),
  }),
  columnHelper.accessor("difficulty", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Difficulty" />
    ),
    sortingFn: numericNullsLast,
    cell: ({ getValue }) => {
      const value = getValue();
      return value === null ? noData : Math.round(value);
    },
  }),
  columnHelper.accessor(topicIntentLabel, {
    id: "intent",
    header: ({ column }) => <SortableHeader column={column} label="Intent" />,
    sortingFn: stringNullsLast,
    cell: ({ getValue }) => getValue() ?? noData,
  }),
  // Measured, so it is set apart from the estimates beside it.
  columnHelper.accessor("position", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Search Console position" />
    ),
    meta: {
      headerClassName: "border-x border-border bg-info/10",
      cellClassName: "border-x border-border bg-info/5",
    },
    sortingFn: numericNullsLast,
    cell: ({ row: { original: topic } }) => (
      <div className="tabular-nums">
        {topic.position === null ? noData : topic.position.toFixed(1)}
        {topic.searchImpressions !== null ? (
          <p className="text-xs text-muted-foreground">
            {topic.searchClicks?.toLocaleString() ?? NO_DATA} clicks ·{" "}
            {topic.searchImpressions.toLocaleString()} impressions
          </p>
        ) : null}
      </div>
    ),
  }),
  columnHelper.display({
    id: "sources",
    header: "Demand sources",
    cell: ({ row }) => (
      <ul className="text-xs">
        {sourceDates(row.original).map(({ source, collectedAt }) => (
          <li key={source}>
            {SOURCE_LABELS[source]}{" "}
            <span className="text-muted-foreground">
              {formatDay(collectedAt)}
            </span>
          </li>
        ))}
      </ul>
    ),
  }),
];

export function TopicsTable({
  projectId,
  topics,
  onOpen,
  activeTopicId,
}: {
  projectId: string;
  topics: TopicRow[];
  onOpen: (topicId: string) => void;
  activeTopicId: string | null;
}) {
  const anchorRef = useSelectionAnchor();
  const accept = useAcceptTopics(projectId);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<Filters>({});
  const [sorting, setSorting] = useState<SortingState>([
    { id: "score", desc: true },
  ]);
  const { status, recommendation, intent, source } = filters;
  const needle = text.trim().toLowerCase();
  // Stable between renders: the pagination reset loops on a new array.
  const rows = useMemo(
    () =>
      topics.filter(
        (t) =>
          (!status || t.status === status) &&
          (!recommendation || t.recommendation === recommendation) &&
          (!intent || (t.intent ?? "unknown") === intent) &&
          (!source || t.sources.some((s) => s.source === source)) &&
          (!needle ||
            `${t.name}\n${t.mainKeyword ?? ""}`.toLowerCase().includes(needle)),
      ),
    [topics, status, recommendation, intent, source, needle],
  );

  const allColumns = useMemo<ColumnDef<TopicRow>[]>(
    () => [
      makeSelectionColumn<TopicRow>(
        anchorRef,
        (row) => `Select ${row.original.name}`,
      ),
      ...columns,
    ],
    [anchorRef],
  );

  const table = useDataTable({
    data: rows,
    columns: allColumns,
    getRowId: (row) => row.id,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    // Only active topics can be accepted.
    enableRowSelection: (row) => row.original.status === "active",
    withSorting: true,
    withPagination: true,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });
  const total = rows.length;
  // A selected topic may have been decided on in the sheet since.
  const selectedIds = topics.flatMap((t) =>
    selection[t.id] && t.status === "active" ? t.id : [],
  );
  const tooMany = selectedIds.length > MAX_ACCEPT_TOPICS;

  return (
    <>
      <DataTable
        table={table}
        isFiltered={
          needle !== "" || !!(status || recommendation || intent || source)
        }
        onClearFilters={() => {
          setText("");
          setFilters({});
        }}
        empty={{
          title: "No topics",
          description: "Topics appear here when a build has grouped keywords.",
        }}
        activeRowId={activeTopicId ?? undefined}
        onRowClick={(row) => onOpen(row.original.id)}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={["csv"]}
                disabled={total === 0}
                onExport={() =>
                  // Every filtered row in displayed order, not only this page.
                  void exportTopicsCsv(
                    table
                      .getPrePaginationRowModel()
                      .rows.map((r) => r.original),
                  )
                }
              />
            }
          >
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search topics"
              aria-label="Search topics"
              className="w-56"
            />
            <FilterSelect
              label="All statuses"
              value={status}
              options={toOptions(STATUSES, TOPIC_STATUS_LABELS)}
              onChange={(next) => setFilters({ ...filters, status: next })}
            />
            <FilterSelect
              label="All recommendations"
              value={recommendation}
              options={toOptions(TOPIC_RECOMMENDATIONS, RECOMMENDATION_LABELS)}
              onChange={(next) =>
                setFilters({ ...filters, recommendation: next })
              }
            />
            <FilterSelect
              label="Any intent"
              value={intent}
              options={toOptions(KEYWORD_INTENTS, INTENT_LABELS)}
              onChange={(next) => setFilters({ ...filters, intent: next })}
            />
            <FilterSelect
              label="All sources"
              value={source}
              options={toOptions(KEYWORD_SOURCES, SOURCE_LABELS)}
              onChange={(next) => setFilters({ ...filters, source: next })}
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
      <TableBulkActionBar
        selectedCount={selectedIds.length}
        onClear={() => setSelection({})}
        actions={
          <TableBulkActionButton
            icon={<Check />}
            disabled={tooMany || accept.isPending}
            onClick={() =>
              accept.mutate(selectedIds, { onSuccess: () => setSelection({}) })
            }
          >
            {tooMany
              ? `Select up to ${MAX_ACCEPT_TOPICS}`
              : `Accept (${selectedIds.length})`}
          </TableBulkActionButton>
        }
      />
    </>
  );
}
