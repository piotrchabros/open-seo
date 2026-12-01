import { Bar, BarChart } from "recharts";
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
import type { BrandGapSeverityPoint } from "@/types/schemas/brandAnalysis";

const chartConfig: ChartConfig = {
  critical: { label: "Critical", color: "#d55e00" },
  moderate: { label: "Moderate", color: "#e69f00" },
  low: { label: "Low", color: "#2563eb" },
};

const shortDate = (value: string | number) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

/** Context gaps per completed run, stacked by severity. */
export function GapSeverityChart({
  points,
}: {
  points: BrandGapSeverityPoint[];
}) {
  if (points.length === 0) {
    return (
      <EmptyState
        variant="plain"
        title="No completed analyses yet"
        description="Gap severity over time appears after your first analysis completes."
      />
    );
  }
  return (
    <ChartContainer
      config={chartConfig}
      className="h-[220px]"
      aria-label="Context gaps per analysis run by severity"
    >
      <BarChart
        data={points}
        margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
      >
        <ChartGrid />
        <ChartXAxis dataKey="createdAt" tickFormatter={shortDate} />
        <ChartYAxis allowDecimals={false} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(label) =>
                new Date(String(label)).toLocaleString()
              }
            />
          }
        />
        <Bar dataKey="critical" stackId="gaps" fill="var(--color-critical)" />
        <Bar dataKey="moderate" stackId="gaps" fill="var(--color-moderate)" />
        <Bar dataKey="low" stackId="gaps" fill="var(--color-low)" />
      </BarChart>
    </ChartContainer>
  );
}
