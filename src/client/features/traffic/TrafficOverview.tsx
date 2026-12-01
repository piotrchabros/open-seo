import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cell, Line, LineChart, Pie, PieChart } from "recharts";
import {
  ChartGrid,
  ChartXAxis,
  ChartYAxis,
} from "@/client/components/ChartAxes";
import { Badge } from "@/client/components/ui/badge";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/client/components/ui/chart";
import type { TrafficViewInput } from "@/types/schemas/traffic";
import {
  formatCount,
  formatDay,
  formatPercent,
  trafficOverviewQueryOptions,
  type TrafficOverviewData,
} from "./queries";
import { AiReferralSection, Panel } from "./AiReferralCards";
import { DataUntil } from "./TrafficShell";

type Overview = TrafficOverviewData;

const PIE_COLORS = [
  "#2563eb",
  "#e69f00",
  "#009e73",
  "#cc79a7",
  "#56b4e9",
  "#d55e00",
  "#6b7280",
];

const lineConfig: ChartConfig = {
  current: { label: "This period", color: "#2563eb" },
  previous: { label: "Previous period", color: "#9ca3af" },
};

const compareItems = [
  { value: "compare", icon: null, label: "Compare" },
  { value: "off", icon: null, label: "Off" },
];

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export function TrafficOverview({
  projectId,
  input,
}: {
  projectId: string;
  input: TrafficViewInput;
}) {
  const query = useQuery(trafficOverviewQueryOptions(input));
  return (
    <QueryState query={query} errorFallback="Couldn't load traffic overview.">
      {(data) => (
        <div className="space-y-6">
          {data.visitsOverTime.total === 0 ? (
            <EmptyState
              title="No AI visits yet"
              description="AI visits are counted after each full UTC day ends, so today's visits show up tomorrow."
            />
          ) : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <LatestVisitCard visit={data.latestAiVisit} />
            <PlatformShareCard platforms={data.platformShare} />
          </div>
          <InsightsList insights={data.insights} />
          <VisitsChart visits={data.visitsOverTime} />
          {data.dataUntil ? <DataUntil day={data.dataUntil} /> : null}
          <AiReferralSection projectId={projectId} ga4={data.ga4} />
        </div>
      )}
    </QueryState>
  );
}

function LatestVisitCard({ visit }: { visit: Overview["latestAiVisit"] }) {
  return (
    <Panel title="Latest AI visit">
      {visit ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium">
            {visit.name}{" "}
            <span className="font-normal text-muted-foreground">
              ({visit.operator})
            </span>
            {visit.unverifiable ? (
              <Badge variant="outline" className="ml-1">
                Unverifiable
              </Badge>
            ) : null}
          </p>
          <p className="truncate font-mono text-xs">{visit.path}</p>
          <p className="text-xs text-muted-foreground">
            {new Date(visit.ts).toLocaleString()}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No AI visits recorded yet.
        </p>
      )}
    </Panel>
  );
}

function PlatformShareCard({
  platforms,
}: {
  platforms: Overview["platformShare"];
}) {
  const data = platforms.map((platform, index) => ({
    ...platform,
    fill: PIE_COLORS[index % PIE_COLORS.length],
  }));
  return (
    <Panel title="Share by AI platform">
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No visits in range.</p>
      ) : (
        <div className="flex items-center gap-4">
          <ChartContainer
            config={{}}
            className="size-[140px] shrink-0"
            aria-label="Share of AI visits by platform"
          >
            <PieChart>
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    nameKey="operator"
                    valueFormatter={(value) => formatCount(Number(value))}
                  />
                }
              />
              <Pie
                data={data}
                dataKey="hits"
                nameKey="operator"
                innerRadius={40}
                strokeWidth={1}
              >
                {data.map((item) => (
                  <Cell key={item.operator} fill={item.fill} />
                ))}
              </Pie>
            </PieChart>
          </ChartContainer>
          <ul className="min-w-0 flex-1 space-y-1 text-sm">
            {data.map((item) => (
              <li key={item.operator} className="flex items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.fill }}
                />
                <span className="truncate">{item.operator}</span>
                <span className="ml-auto text-muted-foreground">
                  {formatPercent(item.share)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function insightText(insight: Overview["insights"][number]) {
  if (insight.kind === "change") {
    if (insight.changePct === null) {
      return `${formatCount(insight.current)} AI visits this period, up from none in the previous period.`;
    }
    const pct = Math.abs(Math.round(insight.changePct));
    const direction = insight.changePct >= 0 ? "up" : "down";
    return `AI visits are ${direction} ${pct}% (${formatCount(insight.current)} vs ${formatCount(insight.previous)} in the previous period).`;
  }
  if (insight.kind === "top_platform") {
    return `${insight.operator} sends ${formatPercent(insight.share)} of AI visits.`;
  }
  return `AI assistants fetched ${formatCount(insight.pages)} pages ${formatCount(insight.fetches)} times, which can mean your content was used in an answer.`;
}

function InsightsList({ insights }: { insights: Overview["insights"] }) {
  if (insights.length === 0) return null;
  return (
    <Panel title="Insights">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {insights.map((insight) => (
          <li key={insight.kind}>{insightText(insight)}</li>
        ))}
      </ul>
    </Panel>
  );
}

function VisitsChart({ visits }: { visits: Overview["visitsOverTime"] }) {
  const [compare, setCompare] = useState("compare");
  const showPrevious = compare === "compare";
  const data = visits.current.map((point, index) => ({
    day: point.day,
    current: point.hits,
    previous: visits.previous[index]?.hits ?? null,
  }));
  return (
    <Panel
      title="AI visits over time"
      action={
        <SegmentedToggle
          showLabels
          items={compareItems}
          value={compare}
          onChange={setCompare}
        />
      }
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>
          <strong>{formatCount(visits.total)}</strong> visits
        </span>
        {visits.peak ? (
          <span className="text-muted-foreground">
            Peak {formatCount(visits.peak.hits)} on {formatDay(visits.peak.day)}
          </span>
        ) : null}
        {showPrevious ? (
          <span className="text-muted-foreground">
            Previous period {formatCount(visits.previousTotal)}
          </span>
        ) : null}
      </div>
      <ChartContainer
        config={lineConfig}
        className="h-[220px]"
        aria-label="Daily AI visits"
      >
        <LineChart
          data={data}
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
          <Line
            type="monotone"
            dataKey="current"
            stroke="var(--color-current)"
            strokeWidth={2}
            dot={data.length < 40}
          />
          {showPrevious ? (
            <Line
              type="monotone"
              dataKey="previous"
              stroke="var(--color-previous)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={false}
            />
          ) : null}
        </LineChart>
      </ChartContainer>
    </Panel>
  );
}
