import { useMemo, useState } from "react";
import type { ColumnDef, RowSelectionState } from "@tanstack/react-table";
import {
  DataTable,
  makeSelectionColumn,
  useDataTable,
  useSelectionAnchor,
} from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  KNOWLEDGE_MATERIALS,
  KNOWLEDGE_MATERIAL_LABELS,
  type KnowledgeDocumentView,
} from "@/types/schemas/knowledge";

const ANY = "any";

const MATERIAL_ITEMS = [
  { value: ANY, label: "Any material" },
  ...KNOWLEDGE_MATERIALS.map((m) => ({
    value: m,
    label: KNOWLEDGE_MATERIAL_LABELS[m],
  })),
];

const isSelectable = (doc: KnowledgeDocumentView) => doc.status === "ready";

/** Pick the knowledge documents an article draws on; only ready ones are selectable. */
export function KnowledgeSelectTable({
  documents,
  selected,
  onSelectedChange,
}: {
  documents: KnowledgeDocumentView[];
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
}) {
  const anchorRef = useSelectionAnchor();
  const [search, setSearch] = useState("");
  const [material, setMaterial] = useState(ANY);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return documents.filter(
      (doc) =>
        (material === ANY ||
          doc.coverage.some((covered) => covered === material)) &&
        (!term ||
          doc.name.toLowerCase().includes(term) ||
          doc.catalogName.toLowerCase().includes(term)),
    );
  }, [documents, search, material]);

  const columns = useMemo<ColumnDef<KnowledgeDocumentView>[]>(
    () => [
      makeSelectionColumn<KnowledgeDocumentView>(
        anchorRef,
        (row) => `Select ${row.original.name}`,
      ),
      {
        id: "name",
        header: "Name",
        cell: ({ row }) => (
          <div className="min-w-48 whitespace-normal">
            <div className="font-medium">{row.original.name}</div>
            {row.original.status === "processing" && (
              <div className="text-xs text-muted-foreground">Processing…</div>
            )}
            {row.original.status === "failed" && (
              <div className="text-xs text-destructive">
                {row.original.error ?? "Failed"}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "catalog",
        header: "Catalog",
        cell: ({ row }) => row.original.catalogName,
      },
      {
        id: "characters",
        header: "Characters",
        meta: { headerClassName: "text-right", cellClassName: "text-right" },
        cell: ({ row }) => row.original.charCount.toLocaleString(),
      },
      {
        id: "coverage",
        header: "Coverage",
        cell: ({ row }) =>
          row.original.coverage.length === 0 ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.original.coverage.map((m) => (
                <Badge key={m} variant="secondary">
                  {KNOWLEDGE_MATERIAL_LABELS[m]}
                </Badge>
              ))}
            </div>
          ),
      },
    ],
    [anchorRef],
  );

  const rowSelection = useMemo<RowSelectionState>(
    () => Object.fromEntries([...selected].map((id) => [id, true])),
    [selected],
  );

  const table = useDataTable({
    data: visible,
    columns,
    state: { rowSelection },
    onRowSelectionChange: (updater) => {
      const next =
        typeof updater === "function" ? updater(rowSelection) : updater;
      onSelectedChange(new Set(Object.keys(next).filter((id) => next[id])));
    },
    getRowId: (doc) => doc.id,
    enableRowSelection: (row) => isSelectable(row.original),
  });

  return (
    <DataTable
      table={table}
      isFiltered={search !== "" || material !== ANY}
      onClearFilters={() => {
        setSearch("");
        setMaterial(ANY);
      }}
      empty={{
        title: "No documents yet",
        description: "Add documents so articles can cite your own material.",
      }}
      toolbar={
        <DataTableToolbar>
          <Input
            aria-label="Search documents"
            className="h-7 w-64"
            placeholder="Search documents"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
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
