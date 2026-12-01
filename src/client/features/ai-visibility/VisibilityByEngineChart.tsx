import { Bar, BarChart } from "recharts";
import {
  ChartGrid,
  ChartXAxis,
  ChartYAxis,
} from "@/client/components/ChartAxes";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/client/components/ui/chart";
import type { AiVisibilityMetricRow } from "@/shared/ai-visibility-metrics";

const chartConfig: ChartConfig = {
  visibility: { label: "Visibility", color: "#2563eb" },
};

/** One bar per engine; an engine without eligible answers has no bar. */
export function VisibilityByEngineChart({
  rows,
}: {
  rows: AiVisibilityMetricRow[];
}) {
  const data = rows.map((row) => ({
    engine: row.label,
    visibility: row.visibility,
  }));
  return (
    <ChartContainer
      config={chartConfig}
      className="h-[220px]"
      aria-label="AI visibility by engine"
    >
      <BarChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
        <ChartGrid />
        <ChartXAxis dataKey="engine" />
        <ChartYAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          tickFormatter={(value: number) => `${value}%`}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              valueFormatter={(value) =>
                value === null || value === undefined
                  ? "—"
                  : `${String(value)}%`
              }
            />
          }
        />
        <Bar
          dataKey="visibility"
          fill="var(--color-visibility)"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ChartContainer>
  );
}
