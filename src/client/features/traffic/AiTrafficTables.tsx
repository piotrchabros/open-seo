import { useMemo, useState } from "react";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import { formatCount, formatPercent, type AiTrafficData } from "./queries";

type Platform = AiTrafficData["platforms"][number];
type RecentVisit = AiTrafficData["recentVisits"][number];
type TopPage = AiTrafficData["topPages"][number];

export const CATEGORY_LABELS: Record<string, string> = {
  ai_assistant: "AI assistants",
  ai_search_crawler: "AI search crawlers",
  ai_agent: "AI training and agents",
  seo_crawler: "Search and SEO crawlers",
};

function matches(query: string, ...fields: string[]) {
  const needle = query.trim().toLowerCase();
  return !needle || fields.some((f) => f.toLowerCase().includes(needle));
}

function BotCell({
  name,
  operator,
  unverifiable,
}: {
  name: string;
  operator: string;
  unverifiable: boolean;
}) {
  return (
    <div>
      <div className="flex items-center gap-1">
        <p className="text-sm">{name}</p>
        {unverifiable ? <Badge variant="outline">Unverifiable</Badge> : null}
      </div>
      <p className="text-xs text-muted-foreground">{operator}</p>
    </div>
  );
}

const visitHelper = createColumnHelper<RecentVisit>();
const visitColumns = [
  visitHelper.accessor("ts", {
    header: ({ column }) => <SortableHeader column={column} label="Time" />,
    cell: ({ getValue }) => new Date(getValue()).toLocaleString(),
  }),
  visitHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Bot" />,
    cell: ({ row }) => <BotCell {...row.original} />,
  }),
  visitHelper.accessor("path", {
    header: ({ column }) => <SortableHeader column={column} label="Page" />,
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate text-xs">{getValue()}</span>
    ),
  }),
  visitHelper.accessor("status", {
    header: ({ column }) => <SortableHeader column={column} label="Status" />,
    cell: ({ getValue }) => {
      const status = getValue();
      return (
        <Badge variant={status >= 400 ? "destructive" : "outline"}>
          {status}
        </Badge>
      );
    },
  }),
];

const platformHelper = createColumnHelper<Platform>();
const platformColumns = [
  platformHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Bot" />,
    cell: ({ row }) => <BotCell {...row.original} />,
  }),
  platformHelper.accessor("category", {
    header: "Type",
    cell: ({ getValue }) => CATEGORY_LABELS[getValue()] ?? getValue(),
  }),
  platformHelper.accessor("hits", {
    header: ({ column }) => <SortableHeader column={column} label="Visits" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  platformHelper.accessor("share", {
    header: ({ column }) => <SortableHeader column={column} label="Share" />,
    cell: ({ getValue }) => formatPercent(getValue()),
  }),
];

const pageHelper = createColumnHelper<TopPage>();
const pageColumns = [
  pageHelper.accessor("path", {
    header: ({ column }) => <SortableHeader column={column} label="Page" />,
    cell: ({ getValue }) => (
      <span className="block max-w-md truncate text-xs">{getValue()}</span>
    ),
  }),
  pageHelper.accessor("hits", {
    header: ({ column }) => <SortableHeader column={column} label="Visits" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
];

function TableToolbar({
  query,
  onQuery,
  placeholder,
  onExport,
}: {
  query: string;
  onQuery: (query: string) => void;
  placeholder: string;
  onExport: () => void;
}) {
  return (
    <DataTableToolbar
      actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
    >
      <Input
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-56"
      />
    </DataTableToolbar>
  );
}

export function PlatformsTable({ platforms }: { platforms: Platform[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => platforms.filter((p) => matches(query, p.name, p.operator, p.botId)),
    [platforms, query],
  );
  const table = useDataTable({
    data: rows,
    columns: platformColumns,
    getRowId: (row) => row.botId,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No AI bots yet" }}
      isFiltered={query.trim() !== ""}
      onClearFilters={() => setQuery("")}
      toolbar={
        <TableToolbar
          query={query}
          onQuery={setQuery}
          placeholder="Filter by bot"
          onExport={() =>
            void exportRows({
              format: "csv",
              feature: "ai-traffic",
              headers: [
                "Bot",
                "Operator",
                "Type",
                "Visits",
                "Share",
                "Verification",
              ],
              rows: rows.map((p) => [
                p.name,
                p.operator,
                CATEGORY_LABELS[p.category] ?? p.category,
                p.hits,
                p.share,
                p.unverifiable ? "unverifiable" : "verified",
              ]),
              filename: "ai-platforms",
            })
          }
        />
      }
    />
  );
}

export function TopPagesTable({
  pages,
  exportName,
}: {
  pages: TopPage[];
  exportName: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => pages.filter((p) => matches(query, p.path)),
    [pages, query],
  );
  const table = useDataTable({
    data: rows,
    columns: pageColumns,
    getRowId: (row) => row.path,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No pages visited yet" }}
      isFiltered={query.trim() !== ""}
      onClearFilters={() => setQuery("")}
      toolbar={
        <TableToolbar
          query={query}
          onQuery={setQuery}
          placeholder="Filter by path"
          onExport={() =>
            void exportRows({
              format: "csv",
              feature: "ai-traffic",
              headers: ["Page", "Visits"],
              rows: rows.map((p) => [p.path, p.hits]),
              filename: exportName,
            })
          }
        />
      }
    />
  );
}

export function RecentVisitsTable({ visits }: { visits: RecentVisit[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => visits.filter((v) => matches(query, v.path, v.name, v.operator)),
    [visits, query],
  );
  const table = useDataTable({
    data: rows,
    columns: visitColumns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No AI visits in this range" }}
      isFiltered={query.trim() !== ""}
      onClearFilters={() => setQuery("")}
      toolbar={
        <TableToolbar
          query={query}
          onQuery={setQuery}
          placeholder="Filter by path or bot"
          onExport={() =>
            void exportRows({
              format: "csv",
              feature: "ai-traffic",
              headers: [
                "Time",
                "Bot",
                "Operator",
                "Page",
                "Status",
                "Verification",
              ],
              rows: rows.map((v) => [
                v.ts,
                v.name,
                v.operator,
                v.path,
                v.status,
                v.unverifiable ? "unverifiable" : "verified",
              ]),
              filename: "ai-recent-visits",
            })
          }
        />
      }
    />
  );
}
