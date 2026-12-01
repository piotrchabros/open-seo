import { useQuery } from "@tanstack/react-query";
import { createColumnHelper } from "@tanstack/react-table";
import { QueryState } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { GoogleConnectionCard } from "@/client/features/integrations/GoogleConnectionCard";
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
    header: "Crawler",
    cell: ({ row }) => (
      <div>
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{row.original.operator}</p>
      </div>
    ),
  }),
  columnHelper.accessor("hits", {
    header: "Visits",
    meta: { cellClassName: "tabular-nums" },
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  columnHelper.accessor("share", {
    header: "Share",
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
            <CrawlersTable crawlers={data.crawlers} />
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
  const table = useDataTable({
    data: crawlers,
    columns,
    getRowId: (row) => row.botId,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No crawler visits in this range" }}
      toolbar={
        <DataTableToolbar>
          <h2 className="text-sm font-semibold">Most active crawlers</h2>
        </DataTableToolbar>
      }
    />
  );
}
