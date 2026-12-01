import { CalendarDays } from "lucide-react";
import { Line, LineChart } from "recharts";
import {
  ChartGrid,
  ChartXAxis,
  ChartYAxis,
} from "@/client/components/ChartAxes";
import { EmptyState } from "@/client/components/EmptyState";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/client/components/ui/chart";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { ContentOverview } from "@/types/schemas/content";
import { CONTENT_RANGE_OPTIONS, type ContentRangeMonths } from "./queries";

const chartConfig: ChartConfig = {
  written: { label: "Written", color: "#0072b2" },
  published: { label: "Published", color: "#009e73" },
  indexed: { label: "Indexed", color: "#e69f00" },
};

const SERIES = ["written", "published", "indexed"] as const;

// Months arrive as "YYYY-MM".
const shortMonth = (value: string | number) =>
  new Date(`${value}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

/** Monthly articles written, published and indexed, with the indexation rate. */
export function ContentChart({
  chart,
  months,
  onMonthsChange,
}: {
  chart: ContentOverview["chart"];
  months: ContentRangeMonths;
  onMonthsChange: (months: ContentRangeMonths) => void;
}) {
  const published = chart.reduce((sum, point) => sum + point.published, 0);
  const indexed = chart.reduce((sum, point) => sum + point.indexed, 0);
  const rate =
    published > 0
      ? Math.min(100, Math.round((100 * indexed) / published))
      : null;
  const empty = chart.every((point) => SERIES.every((key) => point[key] === 0));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select
          items={CONTENT_RANGE_OPTIONS}
          value={months}
          onValueChange={(next) => {
            const option = CONTENT_RANGE_OPTIONS.find(
              (item) => item.value === next,
            );
            if (option) onMonthsChange(option.value);
          }}
        >
          <SelectTrigger size="sm" aria-label="Content date range">
            <CalendarDays className="size-3.5" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CONTENT_RANGE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">
          Indexation rate: {rate === null ? "—" : `${rate}%`}
        </span>
      </div>
      {empty ? (
        <EmptyState variant="plain" title="Nothing written in this period" />
      ) : (
        <ChartContainer
          config={chartConfig}
          className="h-[220px]"
          aria-label="Articles written, published and indexed per month"
        >
          <LineChart
            data={chart}
            margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
          >
            <ChartGrid />
            <ChartXAxis
              dataKey="month"
              scale="band"
              tickFormatter={shortMonth}
            />
            <ChartYAxis allowDecimals={false} />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(label) => shortMonth(String(label))}
                />
              }
            />
            {SERIES.map((key) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={`var(--color-${key})`}
                strokeWidth={2}
                dot={chart.length < 40}
              />
            ))}
          </LineChart>
        </ChartContainer>
      )}
    </div>
  );
}
