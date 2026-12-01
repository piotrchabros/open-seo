import { useMemo, useState } from "react";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { SectionHeader } from "@/client/components/PageHeader";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import { StatCard } from "./TrafficShell";
import { formatCount, formatDay, type AiTrafficData } from "./queries";

type FetchedPage = AiTrafficData["assistantFetches"]["pages"][number];

const columnHelper = createColumnHelper<FetchedPage>();

const columns = [
  columnHelper.accessor("path", {
    header: ({ column }) => <SortableHeader column={column} label="Page" />,
    cell: ({ getValue }) => (
      <span className="block max-w-md truncate text-xs">{getValue()}</span>
    ),
  }),
  columnHelper.accessor("botId", {
    header: ({ column }) => <SortableHeader column={column} label="Bot" />,
  }),
  columnHelper.accessor("fetches", {
    header: ({ column }) => <SortableHeader column={column} label="Fetches" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  columnHelper.accessor((row) => row.lastFetchAt ?? row.lastFetchDay, {
    id: "lastFetch",
    header: ({ column }) => (
      <SortableHeader column={column} label="Last fetch" />
    ),
    cell: ({ row }) =>
      row.original.lastFetchAt
        ? new Date(row.original.lastFetchAt).toLocaleString()
        : formatDay(row.original.lastFetchDay),
  }),
];

function exportPages(pages: FetchedPage[]) {
  return exportRows({
    format: "csv",
    feature: "ai-traffic",
    headers: ["Page", "Bot", "Fetches", "Last fetch"],
    rows: pages.map((p) => [
      p.path,
      p.botId,
      p.fetches,
      p.lastFetchAt ?? p.lastFetchDay,
    ]),
    filename: "ai-assistant-fetches",
  });
}

/**
 * Pages an AI assistant fetched while answering a user. Each fetch is a
 * likely mention or citation in that answer.
 */
export function AssistantFetches({
  fetches,
}: {
  fetches: AiTrafficData["assistantFetches"];
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const pages = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? fetches.pages.filter((p) => p.path.toLowerCase().includes(needle))
      : fetches.pages;
  }, [fetches.pages, query]);
  const table = useDataTable({
    data: pages,
    columns,
    getRowId: (row) => `${row.botId}:${row.path}`,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  return (
    <section className="space-y-3">
      <SectionHeader
        title="ChatGPT signals"
        hint="Pages an AI assistant fetched to answer a user's question. Each fetch is a potential mention of your site."
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard
          label="Potential mentions"
          value={formatCount(fetches.potentialMentions)}
          help="Fetches by AI assistants acting for a user, such as ChatGPT-User."
        />
        <StatCard
          label="Unique pages fetched"
          value={formatCount(fetches.uniquePages)}
        />
      </div>
      <DataTable
        table={table}
        empty={{
          title: "No assistant fetches in this range",
          description:
            "Pages appear here once an AI assistant fetches them for a user.",
        }}
        isFiltered={query.trim() !== ""}
        onClearFilters={() => setQuery("")}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={["csv"]}
                onExport={() => void exportPages(pages)}
              />
            }
          >
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter by path"
              aria-label="Filter fetched pages by path"
              className="h-8 w-56"
            />
          </DataTableToolbar>
        }
      />
    </section>
  );
}
