import { useMemo, useState } from "react";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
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
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onDelete(row.original)}
            >
              Delete
            </DropdownMenuItem>
          )}
        </RowActionsMenu>
      ),
    }),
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
  trashedCatalogs,
  base,
  taggingAvailable,
  onDelete,
  onRestore,
}: {
  documents: KnowledgeDocumentView[];
  trashedCatalogs: KnowledgeCatalogView[];
  base: KnowledgeListBase;
  taggingAvailable: boolean;
  onDelete: (ids: { documentIds: string[] }) => void;
  onRestore: (ids: { catalogIds: string[]; documentIds: string[] }) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [search, setSearch] = useState("");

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
        }),
      ),
    ];
    const needle = search.trim().toLowerCase();
    return needle
      ? all.filter((r) => r.name.toLowerCase().includes(needle))
      : all;
  }, [documents, trashedCatalogs, base, taggingAvailable, search]);

  const columns = useMemo(
    () =>
      buildColumns(
        base,
        (row) => onDelete({ documentIds: [row.id] }),
        (row) =>
          onRestore(
            row.kind === "catalog"
              ? { catalogIds: [row.id], documentIds: [] }
              : { catalogIds: [], documentIds: [row.id] },
          ),
      ),
    [base, onDelete, onRestore],
  );

  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => `${row.kind}:${row.id}`,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  return (
    <DataTable
      table={table}
      isFiltered={search.trim().length > 0}
      onClearFilters={() => setSearch("")}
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
        </DataTableToolbar>
      }
    />
  );
}
