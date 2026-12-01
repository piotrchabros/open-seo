import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
import {
  CATEGORY_LABELS,
  PlatformsTable,
  RecentVisitsTable,
  TopPagesTable,
} from "./AiTrafficTables";
import { CrawlHealth } from "./CrawlHealth";
import { DataUntil, StatCard } from "./TrafficShell";
import {
  aiTrafficQueryOptions,
  formatCount,
  formatDay,
  type AiTrafficData,
} from "./queries";

type GroupBy = "category" | "operator";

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

export function VisitsChart({
  series,
  ariaLabel,
  defaultGroupBy,
}: {
  series: AiTrafficData["series"];
  ariaLabel: string;
  defaultGroupBy?: GroupBy;
}) {
  const [groupBy, setGroupBy] = useState<GroupBy>(defaultGroupBy ?? "category");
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
          aria-label={ariaLabel}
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

function AiTrafficContent({ data }: { data: AiTrafficData }) {
  const { totals } = data;
  if (totals.visits === 0) {
    return (
      <EmptyState
        title="No AI visits in this range"
        description="AI visits appear here after each full UTC day. Try a longer range, or check the connection under Settings."
      />
    );
  }
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total visits"
          value={formatCount(totals.visits)}
          note={
            totals.unverifiableVisits > 0
              ? `${formatCount(totals.unverifiableVisits)} from unverifiable bots`
              : undefined
          }
          help="Includes bots that publish no way to verify them, such as Anthropic's. Requests that fail verification are excluded."
        />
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
      <VisitsChart series={data.series} ariaLabel="AI visits per day" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <SectionHeader title="AI platforms" />
          <PlatformsTable platforms={data.platforms} />
        </section>
        <section className="space-y-3">
          <SectionHeader title="Top pages" />
          <TopPagesTable pages={data.topPages} exportName="ai-top-pages" />
        </section>
      </div>
      <section className="space-y-3">
        <SectionHeader
          title="Recent visits"
          hint="The latest AI visits, verified or from bots that can't be verified. Every hit is under Logs."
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
