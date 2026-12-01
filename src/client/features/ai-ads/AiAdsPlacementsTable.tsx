import { useMemo, useState } from "react";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import type { AiAdsData } from "./queries";

type Placement = AiAdsData["placements"][number];

const KIND_LABELS: Record<Placement["kind"], string> = {
  text_ad: "Text ad",
  shopping: "Shopping",
  sponsored_answer: "Sponsored answer",
};

const columnHelper = createColumnHelper<Placement>();

const columns = [
  columnHelper.accessor((row) => row.collectedAt ?? "", {
    id: "date",
    header: ({ column }) => <SortableHeader column={column} label="Date" />,
    cell: ({ getValue }) => getValue().slice(0, 10) || "—",
  }),
  columnHelper.accessor("prompt", {
    header: ({ column }) => <SortableHeader column={column} label="Prompt" />,
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate">{getValue()}</span>
    ),
  }),
  columnHelper.accessor("advertiserDomain", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Advertiser" />
    ),
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.advertiserDomain}</div>
        {row.original.advertiserName ? (
          <div className="text-xs text-muted-foreground">
            {row.original.advertiserName}
          </div>
        ) : null}
      </div>
    ),
  }),
  columnHelper.accessor((row) => KIND_LABELS[row.kind], {
    id: "type",
    header: ({ column }) => <SortableHeader column={column} label="Type" />,
  }),
  columnHelper.accessor((row) => row.title ?? "", {
    id: "creative",
    header: "Creative",
    enableSorting: false,
    cell: ({ row }) => {
      const { title, url } = row.original;
      if (!title) return "—";
      return url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="block max-w-xs truncate text-primary hover:underline"
        >
          {title}
        </a>
      ) : (
        <span className="block max-w-xs truncate">{title}</span>
      );
    },
  }),
  columnHelper.accessor("position", {
    header: ({ column }) => <SortableHeader column={column} label="Position" />,
  }),
];

function exportPlacements(placements: Placement[]) {
  return exportRows({
    format: "csv",
    feature: "ai-ads",
    headers: [
      "Date",
      "Prompt",
      "Advertiser",
      "Name",
      "Type",
      "Title",
      "URL",
      "Position",
    ],
    rows: placements.map((p) => [
      p.collectedAt?.slice(0, 10) ?? "",
      p.prompt,
      p.advertiserDomain,
      p.advertiserName ?? "",
      KIND_LABELS[p.kind],
      p.title ?? "",
      p.url ?? "",
      p.position,
    ]),
    filename: "ai-ads",
  });
}

export function AiAdsPlacementsTable({
  placements,
}: {
  placements: Placement[];
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? placements.filter(
          (p) =>
            p.advertiserDomain.toLowerCase().includes(needle) ||
            (p.advertiserName ?? "").toLowerCase().includes(needle) ||
            p.prompt.toLowerCase().includes(needle),
        )
      : placements;
  }, [placements, query]);
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  return (
    <DataTable
      table={table}
      empty={{ title: "No ads match this filter" }}
      isFiltered={query.trim() !== ""}
      onClearFilters={() => setQuery("")}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              onExport={() => void exportPlacements(rows)}
            />
          }
        >
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by advertiser or prompt"
            aria-label="Filter ads by advertiser or prompt"
            className="h-8 w-64"
          />
        </DataTableToolbar>
      }
    />
  );
}
