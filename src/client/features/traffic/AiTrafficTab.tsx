import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { Bar, BarChart } from "recharts";
import { sortBy } from "remeda";
import {
  ChartGrid,
  ChartXAxis,
  ChartYAxis,
} from "@/client/components/ChartAxes";
import { EmptyState } from "@/client/components/EmptyState";
import { SectionHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Card, CardContent } from "@/client/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/client/components/ui/chart";
import { AI_BOTS } from "@/shared/ai-bots";
import type { TrafficViewInput } from "@/types/schemas/traffic";
import { AssistantFetches } from "./AssistantFetches";
import { CrawlHealth } from "./CrawlHealth";
import { DataUntil, StatCard } from "./TrafficShell";
import {
  aiTrafficQueryOptions,
  formatCount,
  formatDay,
  formatPercent,
  type AiTrafficData,
} from "./queries";

type GroupBy = "category" | "operator";
type Platform = AiTrafficData["platforms"][number];
type RecentVisit = AiTrafficData["recentVisits"][number];
type TopPage = AiTrafficData["topPages"][number];

const CATEGORY_LABELS: Record<string, string> = {
  ai_assistant: "AI assistants",
  ai_search_crawler: "AI search crawlers",
  ai_agent: "AI training and agents",
  seo_crawler: "Search and SEO crawlers",
};
const BOTS_BY_ID = new Map<string, (typeof AI_BOTS)[number]>(
  AI_BOTS.map((bot) => [bot.id, bot]),
);
// The chart palette has five colors; smaller groups share "Other".
const MAX_GROUPS = 4;
const OTHER = "Other";

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function groupLabel(botId: string, groupBy: GroupBy) {
  const bot = BOTS_BY_ID.get(botId);
  if (!bot) return OTHER;
  return groupBy === "category"
    ? (CATEGORY_LABELS[bot.category] ?? bot.category)
    : bot.operator;
}

/**
 * One stacked bar per day. Series keys are `g0`, `g1`… because operator
 * names are not valid CSS variable names.
 */
function buildChart(series: AiTrafficData["series"], groupBy: GroupBy) {
  const totals = new Map<string, number>();
  for (const row of series) {
    const label = groupLabel(row.botId, groupBy);
    totals.set(label, (totals.get(label) ?? 0) + row.hits);
  }
  const ranked = sortBy([...totals], [([, hits]) => hits, "desc"]).map(
    ([label]) => label,
  );
  const kept = ranked.filter((label) => label !== OTHER).slice(0, MAX_GROUPS);
  const labels = ranked.length > kept.length ? [...kept, OTHER] : kept;
  const keyOf = new Map(labels.map((label, i) => [label, `g${i}`]));

  const byDay = new Map<string, Record<string, number | string>>();
  for (const row of series) {
    const label = groupLabel(row.botId, groupBy);
    const key = keyOf.get(label) ?? keyOf.get(OTHER) ?? "g0";
    const point = byDay.get(row.day) ?? { day: row.day };
    point[key] = Number(point[key] ?? 0) + row.hits;
    byDay.set(row.day, point);
  }
  const config: ChartConfig = Object.fromEntries(
    labels.map((label, i) => [`g${i}`, { label }]),
  );
  const data = sortBy([...byDay.values()], (point) => String(point.day));
  return { config, data, keys: [...keyOf.values()] };
}

function VisitsChart({ series }: { series: AiTrafficData["series"] }) {
  const [groupBy, setGroupBy] = useState<GroupBy>("category");
  const chart = useMemo(() => buildChart(series, groupBy), [series, groupBy]);
  return (
    <Card>
      <CardContent className="space-y-3">
        <SectionHeader
          title="Visits per day"
          action={
            <SegmentedToggle
              showLabels
              items={[
                { value: "category", label: "Type", icon: null },
                { value: "operator", label: "Company", icon: null },
              ]}
              value={groupBy}
              onChange={setGroupBy}
            />
          }
        />
        <ChartContainer
          config={chart.config}
          className="h-[240px]"
          aria-label="AI visits per day"
        >
          <BarChart
            data={chart.data}
            margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
          >
            <ChartGrid />
            <ChartXAxis dataKey="day" tickFormatter={shortDay} />
            <ChartYAxis allowDecimals={false} />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(label) => formatDay(String(label))}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            {chart.keys.map((key) => (
              <Bar
                key={key}
                dataKey={key}
                stackId="visits"
                fill={`var(--color-${key})`}
              />
            ))}
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

function BotCell({ name, operator }: { name: string; operator: string }) {
  return (
    <div>
      <p className="text-sm">{name}</p>
      <p className="text-xs text-muted-foreground">{operator}</p>
    </div>
  );
}

const visitHelper = createColumnHelper<RecentVisit>();
const visitColumns = [
  visitHelper.accessor("ts", {
    header: "Time",
    cell: ({ getValue }) => new Date(getValue()).toLocaleString(),
  }),
  visitHelper.accessor("name", {
    header: "Bot",
    cell: ({ row }) => <BotCell {...row.original} />,
  }),
  visitHelper.accessor("path", {
    header: "Page",
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate text-xs">{getValue()}</span>
    ),
  }),
  visitHelper.accessor("status", {
    header: "Status",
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

function PlatformsTable({ platforms }: { platforms: Platform[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useDataTable({
    data: platforms,
    columns: platformColumns,
    getRowId: (row) => row.botId,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return <DataTable table={table} empty={{ title: "No AI bots yet" }} />;
}

function TopPagesTable({ pages }: { pages: TopPage[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useDataTable({
    data: pages,
    columns: pageColumns,
    getRowId: (row) => row.path,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return <DataTable table={table} empty={{ title: "No pages visited yet" }} />;
}

function RecentVisitsTable({ visits }: { visits: RecentVisit[] }) {
  const table = useDataTable({
    data: visits,
    columns: visitColumns,
    getRowId: (row) => row.id,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No verified AI visits in this range" }}
    />
  );
}

function AiTrafficContent({ data }: { data: AiTrafficData }) {
  const { totals } = data;
  if (totals.visits === 0) {
    return (
      <EmptyState
        title="No AI visits in this range"
        description="Verified AI visits appear here after each full UTC day. Try a longer range, or check the connection under Settings."
      />
    );
  }
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total visits" value={formatCount(totals.visits)} />
        <StatCard
          label="Unique pages"
          value={formatCount(totals.uniquePages)}
        />
        <StatCard
          label="Estimated citations"
          value={formatCount(totals.estimatedCitations)}
          help="Unique pages ChatGPT fetched while answering a user. Each is a likely citation."
        />
        <StatCard
          label="Average per day"
          value={formatCount(Math.round(totals.avgPerDay))}
          note={
            totals.peak
              ? `Peak ${formatCount(totals.peak.hits)} on ${formatDay(totals.peak.day)}`
              : undefined
          }
        />
      </div>
      <VisitsChart series={data.series} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <SectionHeader title="AI platforms" />
          <PlatformsTable platforms={data.platforms} />
        </section>
        <section className="space-y-3">
          <SectionHeader title="Top pages" />
          <TopPagesTable pages={data.topPages} />
        </section>
      </div>
      <section className="space-y-3">
        <SectionHeader
          title="Recent visits"
          hint="The latest verified AI visits. Every hit is under Logs."
        />
        <RecentVisitsTable visits={data.recentVisits} />
      </section>
      <AssistantFetches fetches={data.assistantFetches} />
      <CrawlHealth health={data.crawlHealth} exportName="ai-crawl-problems" />
      <DataUntil day={data.dataUntil} />
    </div>
  );
}

export function AiTrafficTab({
  projectId,
  input,
}: {
  projectId: string;
  input: TrafficViewInput;
}) {
  const query = useQuery(aiTrafficQueryOptions({ ...input, projectId }));
  return (
    <QueryState query={query} errorFallback="Couldn't load AI traffic.">
      {(data) => <AiTrafficContent data={data} />}
    </QueryState>
  );
}
