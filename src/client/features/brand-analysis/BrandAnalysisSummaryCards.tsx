import { Card, CardContent } from "@/client/components/ui/card";
import { formatCount } from "@/shared/format";
import type { BrandAnalysisView } from "@/types/schemas/brandAnalysis";

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

export function BrandAnalysisSummaryCards({
  counts,
  sentimentTrend,
  brandMentioned,
  consistencyAudited,
}: Pick<BrandAnalysisView, "counts" | "sentimentTrend" | "brandMentioned"> & {
  consistencyAudited: boolean | null;
}) {
  const latest = sentimentTrend.at(-1);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <StatCard
        label="Brand sentiment"
        value={
          latest ? `${Math.round(latest.positive * 100)}% positive` : "No data"
        }
      />
      <StatCard
        label="Consistency issues"
        value={
          !brandMentioned
            ? "No data"
            : consistencyAudited === false
              ? "Not audited"
              : formatCount(counts.statements)
        }
      />
      <StatCard label="Topics detected" value={formatCount(counts.topics)} />
      <StatCard
        label="Unique leaders"
        value={formatCount(counts.uniqueLeaders)}
      />
      <StatCard label="Context gaps" value={formatCount(counts.gaps)} />
    </div>
  );
}
