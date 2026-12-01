import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { SectionHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { GoogleConnectionCard } from "@/client/features/integrations/GoogleConnectionCard";
import { exportRows } from "@/client/lib/exportRows";
import { VisitsChart } from "./AiTrafficTab";
import { TopPagesTable } from "./AiTrafficTables";
import { CrawlHealth } from "./CrawlHealth";
import {
  formatCount,
  formatPercent,
  seoTrafficQueryOptions,
  type SeoTrafficData,
} from "./queries";
import { SitemapCoverage } from "./SitemapCoverage";
import { DataUntil, StatCard } from "./TrafficShell";
import type { TrafficViewInput } from "@/types/schemas/traffic";

type Crawler = SeoTrafficData["crawlers"][number];

const columnHelper = createColumnHelper<Crawler>();
const columns = [
  columnHelper.accessor("name", {
    header: ({ column }) => <SortableHeader column={column} label="Crawler" />,
    cell: ({ row }) => (
      <div>
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{row.original.operator}</p>
      </div>
    ),
  }),
  columnHelper.accessor("hits", {
    header: ({ column }) => <SortableHeader column={column} label="Visits" />,
    meta: { cellClassName: "tabular-nums" },
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  columnHelper.accessor("share", {
    header: ({ column }) => <SortableHeader column={column} label="Share" />,
    meta: { cellClassName: "tabular-nums" },
    cell: ({ getValue }) => formatPercent(getValue()),
  }),
];

export function SeoCrawlersTab({
  projectId,
  input,
}: {
  projectId: string;
  input: TrafficViewInput;
}) {
  const query = useQuery(seoTrafficQueryOptions(input));
  return (
    <div className="space-y-6">
      <GoogleConnectionCard provider="gsc" projectId={projectId} />
      <QueryState query={query} errorFallback="Couldn't load crawler traffic.">
        {(data) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Crawler visits"
                value={formatCount(data.totals.visits)}
              />
              <StatCard
                label="Unique pages"
                value={formatCount(data.totals.uniquePages)}
              />
              <StatCard
                label="Avg per day"
                value={formatCount(Math.round(data.totals.avgPerDay))}
              />
              <StatCard
                label="Peak day"
                value={
                  data.totals.peak ? formatCount(data.totals.peak.hits) : "—"
                }
                note={data.totals.peak?.day}
              />
            </div>
            <VisitsChart
              series={data.series}
              ariaLabel="Crawler visits per day"
              defaultGroupBy="operator"
            />
            <div className="grid gap-6 lg:grid-cols-2">
              <CrawlersTable crawlers={data.crawlers} />
              <section className="space-y-3">
                <SectionHeader title="Top pages" />
                <TopPagesTable
                  pages={data.topPages}
                  exportName="seo-top-pages"
                />
              </section>
            </div>
            <CrawlHealth
              health={data.crawlHealth}
              exportName="seo-crawl-problems"
            />
            <DataUntil day={data.dataUntil} />
          </>
        )}
      </QueryState>
      <SitemapCoverage projectId={projectId} />
    </div>
  );
}

function CrawlersTable({ crawlers }: { crawlers: Crawler[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? crawlers.filter((c) =>
          [c.name, c.operator, c.botId].some((v) =>
            v.toLowerCase().includes(needle),
          ),
        )
      : crawlers;
  }, [crawlers, query]);
  const table = useDataTable({
    data: filtered,
    columns,
    getRowId: (row) => row.botId,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No crawler visits in this range" }}
      isFiltered={query.trim() !== ""}
      onClearFilters={() => setQuery("")}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              onExport={() =>
                void exportRows({
                  format: "csv",
                  feature: "ai-traffic",
                  headers: ["Crawler", "Operator", "Visits", "Share"],
                  rows: filtered.map((c) => [
                    c.name,
                    c.operator,
                    c.hits,
                    c.share,
                  ]),
                  filename: "seo-crawlers",
                })
              }
            />
          }
        >
          <h2 className="text-sm font-semibold">Most active crawlers</h2>
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by crawler"
            aria-label="Filter crawlers"
            className="h-8 w-56"
          />
        </DataTableToolbar>
      }
    />
  );
}
