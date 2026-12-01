import { useMemo, useState } from "react";
import {
  createColumnHelper,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import { Search } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import {
  DataTable,
  makeSelectionColumn,
  useDataTable,
  useSelectionAnchor,
} from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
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
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { formatRelativeTime } from "@/client/lib/relative-time";
import {
  KNOWLEDGE_MATERIALS,
  KNOWLEDGE_MATERIAL_LABELS,
  knowledgeFileType,
  type KnowledgeCatalogView,
  type KnowledgeDocumentView,
  type KnowledgeListBase,
  type KnowledgeMaterial,
} from "@/types/schemas/knowledge";

const EXPORT_ACTIONS: ExportFormat[] = ["csv", "copy-json"];

const MATERIAL_ITEMS = [
  { value: "any", label: "Any material" },
  ...KNOWLEDGE_MATERIALS.map((m) => ({
    value: m,
    label: KNOWLEDGE_MATERIAL_LABELS[m],
  })),
];

/** A document, or in the trash view a deleted catalog. */
type KnowledgeRow = {
  id: string;
  kind: "document" | "catalog";
  name: string;
  catalogName: string | null;
  type: string;
  chars: number;
  coverage: KnowledgeMaterial[];
  /** Replaces the coverage count, for example while the document is processed. */
  status: string | null;
  updatedAt: string;
  /** Whether the row can be picked when selection is on; only ready documents. */
  selectable: boolean;
  /** A document whose tagging failed, so it can be tagged again. */
  retryable: boolean;
};

function documentType(doc: KnowledgeDocumentView) {
  if (doc.kind === "url") return "URL";
  if (doc.kind === "text") return "Text";
  return knowledgeFileType(doc.name)?.toUpperCase() ?? "File";
}

function documentStatus(doc: KnowledgeDocumentView, taggingAvailable: boolean) {
  if (doc.status === "processing") return "Processing…";
  if (doc.status === "failed") return doc.error ?? "Failed";
  if (!taggingAvailable && doc.coverage.length === 0) {
    return "Not tagged — needs an AI model key";
  }
  return null;
}

function coverageLabels(coverage: KnowledgeMaterial[]) {
  return coverage.map((m) => KNOWLEDGE_MATERIAL_LABELS[m]).join(", ");
}

const columnHelper = createColumnHelper<KnowledgeRow>();

function buildColumns(
  base: KnowledgeListBase,
  onDelete: (row: KnowledgeRow) => void,
  onRestore: (row: KnowledgeRow) => void,
  onRetry: ((row: KnowledgeRow) => void) | undefined,
  showActions: boolean,
) {
  return [
    columnHelper.accessor("name", {
      header: ({ column }) => <SortableHeader column={column} label="Name" />,
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="max-w-xs truncate font-medium">
            {row.original.name}
          </span>
          {row.original.catalogName ? (
            <Badge variant="outline" size="sm">
              {row.original.catalogName}
            </Badge>
          ) : null}
        </div>
      ),
    }),
    columnHelper.accessor("type", {
      header: "Type",
      cell: ({ getValue }) => getValue(),
    }),
    columnHelper.accessor("chars", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Characters" />
      ),
      cell: ({ getValue }) => getValue().toLocaleString(),
    }),
    columnHelper.display({
      id: "coverage",
      header: "Coverage",
      cell: ({ row }) =>
        row.original.status ? (
          <span className="text-xs text-muted-foreground">
            {row.original.status}
          </span>
        ) : (
          <span
            className="tabular-nums"
            title={coverageLabels(row.original.coverage) || "No materials"}
          >
            {row.original.coverage.length}/{KNOWLEDGE_MATERIALS.length}
          </span>
        ),
    }),
    columnHelper.accessor("updatedAt", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Updated" />
      ),
      cell: ({ getValue }) => (
        <span className="text-muted-foreground">
          {formatRelativeTime(getValue())}
        </span>
      ),
    }),
    ...(showActions
      ? [
          columnHelper.display({
            id: "actions",
            meta: { cellClassName: "w-8 text-right" },
            cell: ({ row }) => (
              <RowActionsMenu label={`Actions for ${row.original.name}`}>
                {base === "trash" ? (
                  <DropdownMenuItem onClick={() => onRestore(row.original)}>
                    Restore
                  </DropdownMenuItem>
                ) : (
                  <>
                    {row.original.retryable && onRetry ? (
                      <DropdownMenuItem onClick={() => onRetry(row.original)}>
                        Retry tagging
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => onDelete(row.original)}
                    >
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </RowActionsMenu>
            ),
          }),
        ]
      : []),
  ];
}

function exportKnowledge(rows: KnowledgeRow[], format: ExportFormat) {
  return exportRows({
    format,
    feature: "knowledge",
    headers: [
      "Name",
      "Catalog",
      "Type",
      "Characters",
      "Coverage",
      "Status",
      "Updated",
    ],
    rows: rows.map((r) => [
      r.name,
      r.catalogName,
      r.type,
      r.chars,
      coverageLabels(r.coverage),
      r.status,
      r.updatedAt,
    ]),
    filename: "knowledge",
  });
}

/** The documents of the selected base or catalog; in the trash, deleted catalogs too. */
export function KnowledgeTable({
  documents,
  trashedCatalogs = [],
  base,
  taggingAvailable,
  onDelete,
  onRestore,
  onRetry,
  selection,
}: {
  documents: KnowledgeDocumentView[];
  trashedCatalogs?: KnowledgeCatalogView[];
  base: KnowledgeListBase;
  taggingAvailable: boolean;
  onDelete?: (ids: { documentIds: string[] }) => void;
  onRestore?: (ids: { catalogIds: string[]; documentIds: string[] }) => void;
  onRetry?: (documentId: string) => void;
  /** Turns on checkboxes; only ready documents can be selected. */
  selection?: {
    selected: Set<string>;
    onSelectedChange: (next: Set<string>) => void;
  };
}) {
  const anchorRef = useSelectionAnchor();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [search, setSearch] = useState("");
  const [material, setMaterial] = useState<KnowledgeMaterial | "any">("any");

  const rows = useMemo(() => {
    const all: KnowledgeRow[] = [
      ...(base === "trash" ? trashedCatalogs : []).map(
        (catalog): KnowledgeRow => ({
          id: catalog.id,
          kind: "catalog",
          name: catalog.name,
          catalogName: null,
          type: "Catalog",
          chars: catalog.chars,
          coverage: catalog.coverage,
          status: null,
          updatedAt: catalog.deletedAt ?? catalog.updatedAt,
          selectable: false,
          retryable: false,
        }),
      ),
      ...documents.map(
        (doc): KnowledgeRow => ({
          id: doc.id,
          kind: "document",
          name: doc.name,
          catalogName: doc.catalogName,
          type: documentType(doc),
          chars: doc.charCount,
          coverage: doc.coverage,
          status: documentStatus(doc, taggingAvailable),
          updatedAt: doc.deletedAt ?? doc.updatedAt,
          selectable: doc.status === "ready",
          retryable: doc.status === "failed",
        }),
      ),
    ];
    const needle = search.trim().toLowerCase();
    return all.filter(
      (r) =>
        (!needle || r.name.toLowerCase().includes(needle)) &&
        (material === "any" || r.coverage.includes(material)),
    );
  }, [documents, trashedCatalogs, base, taggingAvailable, search, material]);

  const selectable = selection !== undefined;
  const columns = useMemo(() => {
    const dataColumns = buildColumns(
      base,
      (row) => onDelete?.({ documentIds: [row.id] }),
      (row) =>
        onRestore?.(
          row.kind === "catalog"
            ? { catalogIds: [row.id], documentIds: [] }
            : { catalogIds: [], documentIds: [row.id] },
        ),
      onRetry && ((row) => onRetry(row.id)),
      Boolean(onDelete && onRestore),
    );
    return selectable
      ? [
          makeSelectionColumn<KnowledgeRow>(
            anchorRef,
            (row) => `Select ${row.original.name}`,
          ),
          ...dataColumns,
        ]
      : dataColumns;
  }, [base, onDelete, onRestore, onRetry, selectable, anchorRef]);

  const selected = selection?.selected;
  const rowSelection = useMemo<RowSelectionState>(
    () => Object.fromEntries([...(selected ?? [])].map((id) => [id, true])),
    [selected],
  );

  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting, rowSelection },
    onSortingChange: setSorting,
    onRowSelectionChange: (updater) => {
      const next =
        typeof updater === "function" ? updater(rowSelection) : updater;
      selection?.onSelectedChange(
        new Set(Object.keys(next).filter((id) => next[id])),
      );
    },
    enableRowSelection: (row) => row.original.selectable,
    withSorting: true,
  });

  return (
    <DataTable
      table={table}
      isFiltered={search.trim().length > 0 || material !== "any"}
      onClearFilters={() => {
        setSearch("");
        setMaterial("any");
      }}
      empty={
        base === "trash"
          ? { title: "Trash is empty" }
          : {
              title: "No documents yet",
              description:
                "Add documents to a catalog to build the knowledge base.",
            }
      }
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={EXPORT_ACTIONS}
              onExport={(format) => void exportKnowledge(rows, format)}
            />
          }
        >
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search by name"
              placeholder="Search by name"
              className="h-8 w-56 pl-8"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select
            items={MATERIAL_ITEMS}
            value={material}
            onValueChange={(next) => next && setMaterial(next)}
          >
            <SelectTrigger size="sm" aria-label="Filter by material">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MATERIAL_ITEMS.map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DataTableToolbar>
      }
    />
  );
}
