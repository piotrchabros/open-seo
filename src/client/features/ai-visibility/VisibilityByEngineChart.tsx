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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { HelpLabel } from "@/client/components/HelpLabel";
import { ENGINE_WEIGHTS } from "@/shared/ai-engine-weights";
import type { AiVisibilityMetricRow } from "@/shared/ai-visibility-metrics";
import { EngineLabel } from "./EngineLabel";
import { SentimentCounts } from "./SentimentSplit";

const chartConfig: ChartConfig = {
  visibility: { label: "Visibility", color: "#2563eb" },
};

const percent = (value: number | null) => (value === null ? "—" : `${value}%`);

/**
 * One bar per engine, then a row per engine with the other metrics. An engine
 * without eligible answers has neither.
 */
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
    <>
      <ChartContainer
        config={chartConfig}
        className="h-[220px]"
        aria-label="AI visibility by engine"
      >
        <BarChart
          data={data}
          margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
        >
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
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Engine</TableHead>
            <TableHead>Visibility</TableHead>
            <TableHead>
              <HelpLabel
                label="Reach weight"
                helpText="This engine's share of the Reach Index. For a single engine, reach equals its visibility."
              />
            </TableHead>
            <TableHead>Avg position</TableHead>
            <TableHead>Citation rate</TableHead>
            <TableHead>Sentiment</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>
                {row.engine ? (
                  <EngineLabel engine={row.engine} label={row.label} />
                ) : (
                  row.label
                )}
              </TableCell>
              <TableCell>{percent(row.visibility)}</TableCell>
              <TableCell>
                {row.engine
                  ? `${Math.round(ENGINE_WEIGHTS[row.engine] * 100)}%`
                  : "—"}
              </TableCell>
              <TableCell>
                {row.avgPosition === null ? "—" : String(row.avgPosition)}
              </TableCell>
              <TableCell>{percent(row.citationRate)}</TableCell>
              <TableCell>
                <SentimentCounts sentiment={row.sentiment} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
