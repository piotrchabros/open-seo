import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import type {
  ColumnDef,
  HeaderContext,
  RowSelectionState,
  SortingState,
} from "@tanstack/react-table";
import { Globe } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import {
  DataTable,
  makeSelectionColumn,
  useDataTable,
  useSelectionAnchor,
} from "@/client/components/table/DataTable";
import {
  DataTableTabs,
  DataTableToolbar,
} from "@/client/components/table/DataTableToolbar";
import {
  numericNullsLast,
  stringNullsLast,
} from "@/client/components/table/nullSafeSort";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import {
  TableBulkActionBar,
  TableBulkActionButton,
} from "@/client/components/table/TableBulkActionBar";
import { Badge } from "@/client/components/ui/badge";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { TabsTrigger } from "@/client/components/ui/tabs";
import { exportRows } from "@/client/lib/exportRows";
import {
  CONTENT_INDEX_STATES,
  CONTENT_ITEM_STATUSES,
  type ContentItemStatus,
  type ContentLibraryRow,
} from "@/types/schemas/content";
import { INDEX_LABELS, ORIGIN_HINTS, STATUS_LABELS } from "./libraryLabels";
import { PublishDialog } from "./PublishDialog";
import { useRequestIndexing } from "./queries";

const MAX_INDEXING_BATCH = 25;
const ALL = "all";
const NOT_REQUESTED = "not_requested";

const INDEX_ITEMS = [
  { value: ALL, label: "Any indexing" },
  { value: NOT_REQUESTED, label: "Not requested" },
  ...CONTENT_INDEX_STATES.map((state) => ({
    value: state,
    label: INDEX_LABELS[state],
  })),
];

const isLive = (row: ContentLibraryRow) =>
  row.status === "published" || row.status === "tracked";

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

const sortHeader =
  (label: string, align?: "right") =>
  ({ column }: HeaderContext<ContentLibraryRow, unknown>) => (
    <SortableHeader column={column} label={label} align={align} />
  );

function StatusCell({ row }: { row: ContentLibraryRow }) {
  if (row.generationStatus === "failed") {
    return <Badge variant="destructive">Generation failed</Badge>;
  }
  if (row.generationStatus) {
    return <Badge variant="info">Generating…</Badge>;
  }
  return (
    <Badge variant={isLive(row) ? "success" : "secondary"}>
      {STATUS_LABELS[row.status]}
    </Badge>
  );
}

export function LibraryTable({
  projectId,
  rows,
}: {
  projectId: string;
  rows: ContentLibraryRow[];
}) {
  const anchorRef = useSelectionAnchor();
  const [tab, setTab] = useState<string>(ALL);
  const [search, setSearch] = useState("");
  const [indexing, setIndexing] = useState(ALL);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [publishing, setPublishing] = useState<ContentLibraryRow | null>(null);
  const requestIndexing = useRequestIndexing(projectId);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (tab === ALL || row.status === tab) &&
        (indexing === ALL ||
          (indexing === NOT_REQUESTED
            ? row.indexState === null
            : row.indexState === indexing)) &&
        (!term ||
          row.title.toLowerCase().includes(term) ||
          (row.prompt ?? "").toLowerCase().includes(term)),
    );
  }, [rows, tab, search, indexing]);

  const columns = useMemo<ColumnDef<ContentLibraryRow>[]>(
    () => [
      makeSelectionColumn<ContentLibraryRow>(
        anchorRef,
        (row) => `Select ${row.original.title}`,
      ),
      {
        id: "title",
        accessorKey: "title",
        sortingFn: stringNullsLast,
        header: sortHeader("Name"),
        cell: ({ row }) => (
          <div className="min-w-48 whitespace-normal">
            <div className="font-medium">{row.original.title}</div>
            {ORIGIN_HINTS[row.original.origin] && (
              <div className="text-xs text-muted-foreground">
                {ORIGIN_HINTS[row.original.origin]}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "prompt",
        header: "Related prompt",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.promptId && row.original.prompt ? (
            <Link
              className="line-clamp-2 max-w-64 whitespace-normal underline-offset-2 hover:underline"
              to="/p/$projectId/ai-visibility/prompts/$promptId"
              params={{ projectId, promptId: row.original.promptId }}
            >
              {row.original.prompt}
            </Link>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "status",
        accessorKey: "status",
        sortingFn: stringNullsLast,
        header: sortHeader("Status"),
        cell: ({ row }) => <StatusCell row={row.original} />,
      },
      {
        id: "author",
        header: "Author",
        enableSorting: false,
        cell: ({ row }) => row.original.authorName ?? "—",
      },
      {
        id: "publishedAt",
        accessorKey: "publishedAt",
        sortingFn: stringNullsLast,
        header: sortHeader("Publication"),
        cell: ({ row }) => {
          const { publicationUrl, publishedAt } = row.original;
          if (!publicationUrl) {
            return <span className="text-muted-foreground">—</span>;
          }
          return (
            <div className="max-w-56">
              <SafeExternalLink
                url={publicationUrl}
                label={publicationUrl.replace(/^https?:\/\//, "")}
                className="inline-flex max-w-full items-center gap-1 truncate underline-offset-2 hover:underline"
              />
              {publishedAt && (
                <div className="text-xs text-muted-foreground">
                  {formatDate(publishedAt)}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "indexing",
        header: "Indexing",
        enableSorting: false,
        cell: ({ row }) => {
          const { indexState, indexCheckedAt } = row.original;
          if (!indexState) {
            return <span className="text-muted-foreground">—</span>;
          }
          return (
            <div>
              <div>{INDEX_LABELS[indexState]}</div>
              {indexCheckedAt && (
                <div className="text-xs text-muted-foreground">
                  Checked {formatDate(indexCheckedAt)}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "citations",
        accessorKey: "citations",
        sortingFn: numericNullsLast,
        header: sortHeader("Citations", "right"),
        meta: { headerClassName: "text-right", cellClassName: "text-right" },
        cell: ({ row }) => row.original.citations,
      },
      {
        id: "actions",
        size: 32,
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          const canPublish = item.status === "draft" || item.status === "ready";
          if (!canPublish && !isLive(item)) return null;
          return (
            <RowActionsMenu label={`Actions for ${item.title}`}>
              {canPublish ? (
                <DropdownMenuItem onClick={() => setPublishing(item)}>
                  Mark published…
                </DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onClick={() => setPublishing(item)}>
                    Change URL…
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!item.publicationUrl}
                    onClick={() => requestIndexing.mutate([item.id])}
                  >
                    Request indexing
                  </DropdownMenuItem>
                </>
              )}
            </RowActionsMenu>
          );
        },
      },
    ],
    [anchorRef, projectId, requestIndexing],
  );

  const table = useDataTable({
    data: visible,
    columns,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    getRowId: (row) => row.id,
    enableRowSelection: (row) =>
      isLive(row.original) && !!row.original.publicationUrl,
    withSorting: true,
  });

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const tooMany = selectedIds.length > MAX_INDEXING_BATCH;
  const isFiltered = search !== "" || indexing !== ALL || tab !== ALL;

  const exportCsv = () =>
    exportRows({
      format: "csv",
      feature: "content-library",
      filename: "content-library",
      headers: [
        "Name",
        "Related prompt",
        "Status",
        "Author",
        "Publication URL",
        "Published",
        "Indexing",
        "Citations",
      ],
      rows: visible.map((row) => [
        row.title,
        row.prompt,
        STATUS_LABELS[row.status],
        row.authorName,
        row.publicationUrl,
        row.publishedAt,
        row.indexState ? INDEX_LABELS[row.indexState] : null,
        row.citations,
      ]),
    });

  const count = (status: ContentItemStatus) =>
    rows.filter((row) => row.status === status).length;

  return (
    <>
      <DataTable
        table={table}
        isFiltered={isFiltered}
        onClearFilters={() => {
          setTab(ALL);
          setSearch("");
          setIndexing(ALL);
        }}
        empty={{
          title: "No articles yet",
          description:
            "Articles you write or optimize appear here, from brief to tracked publication.",
        }}
        toolbar={
          <>
            <DataTableTabs
              value={tab}
              onValueChange={(value) => {
                setTab(value);
                setSelection({});
              }}
            >
              <TabsTrigger value={ALL}>All ({rows.length})</TabsTrigger>
              {CONTENT_ITEM_STATUSES.map((status) => (
                <TabsTrigger key={status} value={status}>
                  {STATUS_LABELS[status]} ({count(status)})
                </TabsTrigger>
              ))}
            </DataTableTabs>
            <DataTableToolbar
              actions={
                <ExportMenu
                  actions={["csv"]}
                  onExport={() => void exportCsv()}
                />
              }
            >
              <Input
                aria-label="Search articles"
                className="h-7 w-64"
                placeholder="Search titles or prompts"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Select
                items={INDEX_ITEMS}
                value={indexing}
                onValueChange={(next) => next && setIndexing(next)}
              >
                <SelectTrigger size="sm" aria-label="Filter by indexing">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INDEX_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </DataTableToolbar>
          </>
        }
      />
      <TableBulkActionBar
        selectedCount={selectedIds.length}
        onClear={() => setSelection({})}
        actions={
          <TableBulkActionButton
            icon={<Globe />}
            disabled={tooMany || requestIndexing.isPending}
            onClick={() =>
              requestIndexing.mutate(selectedIds, {
                onSuccess: () => setSelection({}),
              })
            }
          >
            {tooMany
              ? `Select up to ${MAX_INDEXING_BATCH}`
              : `Request indexing (${selectedIds.length})`}
          </TableBulkActionButton>
        }
      />
      {publishing && (
        <PublishDialog
          projectId={projectId}
          item={publishing}
          onClose={() => setPublishing(null)}
        />
      )}
    </>
  );
}
