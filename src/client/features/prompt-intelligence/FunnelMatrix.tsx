import { sort } from "remeda";
import { ExportMenu } from "@/client/components/ExportMenu";
import { Badge } from "@/client/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { exportRows } from "@/client/lib/exportRows";
import {
  FUNNEL_STAGES,
  FUNNEL_STAGE_LABELS,
  type PromptIntelligence,
} from "@/shared/prompt-intelligence";

export function FunnelMatrix({
  funnel,
  leastCoveredStage,
}: Pick<PromptIntelligence, "funnel" | "leastCoveredStage">) {
  const topics = sort(Object.keys(funnel), (a, b) => a.localeCompare(b));
  if (topics.length === 0) {
    return (
      <div className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground border-border">
        No prompts with a funnel stage yet
      </div>
    );
  }
  const stageTotals = FUNNEL_STAGES.map((stage) =>
    topics.reduce((sum, topic) => sum + (funnel[topic]?.[stage] ?? 0), 0),
  );
  const grandTotal = stageTotals.reduce((sum, n) => sum + n, 0);

  const exportCsv = () =>
    exportRows({
      format: "csv",
      feature: "prompt_intelligence_funnel",
      filename: "prompt-funnel-coverage",
      headers: [
        "Topic",
        ...FUNNEL_STAGES.map((stage) => FUNNEL_STAGE_LABELS[stage]),
        "Total",
      ],
      rows: [
        ...topics.map((topic) => {
          const counts = FUNNEL_STAGES.map(
            (stage) => funnel[topic]?.[stage] ?? 0,
          );
          return [topic, ...counts, counts.reduce((sum, n) => sum + n, 0)];
        }),
        ["Total", ...stageTotals, grandTotal],
      ],
    });

  return (
    <div className="overflow-hidden rounded-lg border bg-card border-border">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2 border-border">
        <div>
          <h2 className="text-sm font-medium">Funnel coverage</h2>
          {leastCoveredStage && (
            <p className="text-xs text-muted-foreground">
              Least covered stage: {FUNNEL_STAGE_LABELS[leastCoveredStage]}
            </p>
          )}
        </div>
        <ExportMenu actions={["csv"]} onExport={() => void exportCsv()} />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Topic</TableHead>
            {FUNNEL_STAGES.map((stage) => (
              <TableHead key={stage} className="text-right">
                {FUNNEL_STAGE_LABELS[stage]}
                {stage === leastCoveredStage && (
                  <Badge variant="outline" className="ml-2">
                    Least covered
                  </Badge>
                )}
              </TableHead>
            ))}
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {topics.map((topic) => {
            const counts = FUNNEL_STAGES.map(
              (stage) => funnel[topic]?.[stage] ?? 0,
            );
            return (
              <TableRow key={topic}>
                <TableCell className="font-medium">{topic}</TableCell>
                {FUNNEL_STAGES.map((stage, i) => (
                  <TableCell
                    key={stage}
                    className="text-right tabular-nums text-muted-foreground"
                  >
                    {counts[i] || "—"}
                  </TableCell>
                ))}
                <TableCell className="text-right tabular-nums font-medium">
                  {counts.reduce((sum, n) => sum + n, 0)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="font-medium">Total</TableCell>
            {stageTotals.map((total, i) => (
              <TableCell
                key={FUNNEL_STAGES[i]}
                className="text-right tabular-nums"
              >
                {total}
              </TableCell>
            ))}
            <TableCell className="text-right tabular-nums">
              {grandTotal}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
