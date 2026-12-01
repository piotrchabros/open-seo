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
import type { BrandSentimentPoint } from "@/types/schemas/brandAnalysis";

const chartConfig: ChartConfig = {
  positive: { label: "Positive", color: "#009e73" },
  neutral: { label: "Neutral", color: "#6b7280" },
  negative: { label: "Negative", color: "#d55e00" },
};

const shortDay = (value: string | number) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** Daily share of own-brand mentions by sentiment. */
export function SentimentTrendChart({
  trend,
}: {
  trend: BrandSentimentPoint[];
}) {
  if (trend.length === 0) {
    return (
      <EmptyState
        variant="plain"
        title="No sentiment data yet"
        description="Sentiment is assessed after tracking runs mention your brand."
      />
    );
  }
  const data = trend.map((point) => ({
    day: point.day,
    positive: Math.round(point.positive * 100),
    neutral: Math.round(point.neutral * 100),
    negative: Math.round(point.negative * 100),
  }));
  return (
    <ChartContainer
      config={chartConfig}
      className="h-[220px]"
      aria-label="Daily share of brand mentions by sentiment"
    >
      <LineChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
        <ChartGrid />
        <ChartXAxis dataKey="day" scale="band" tickFormatter={shortDay} />
        <ChartYAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          tickFormatter={(value: number) => `${value}%`}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(label) => shortDay(String(label))}
              valueFormatter={(value) => `${String(value)}%`}
            />
          }
        />
        {(["positive", "neutral", "negative"] as const).map((key) => (
          <Line
            key={key}
            type="monotone"
            dataKey={key}
            stroke={`var(--color-${key})`}
            strokeWidth={2}
            dot={data.length < 40}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}
