import { HelpLabel } from "@/client/components/HelpLabel";
import { ENGINE_WEIGHTS } from "@/shared/ai-engine-weights";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import type { AiVisibilityMetrics } from "@/shared/ai-visibility-metrics";
import { aiEngineSchema } from "@/types/schemas/ai-visibility";

function percent(value: number | null) {
  return value === null ? "—" : `${value}%`;
}

function reachHelp({ source, asOf }: AiVisibilityMetrics["weights"]) {
  const weights = aiEngineSchema.options
    .map(
      (engine) =>
        `${AI_ENGINE_LABELS[engine]} ${Math.round(ENGINE_WEIGHTS[engine] * 100)}%`,
    )
    .join(", ");
  return `Visibility blended across engines using these weights: ${weights}. ${source} Weights as of ${asOf}.`;
}

export function VisibilityMetricCards({
  metrics,
}: {
  metrics: AiVisibilityMetrics;
}) {
  const { overall, brandRank, excludedAnswers } = metrics;
  const cards = [
    {
      label: "Visibility",
      help: "Share of answers that mention your brand.",
      value: percent(overall.visibility),
    },
    {
      label: "Reach Index",
      help: reachHelp(metrics.weights),
      value: percent(overall.reachIndex),
    },
    {
      label: "Average position",
      help: "Where your brand is first mentioned among tracked brands. 1 = best.",
      value: overall.avgPosition === null ? "—" : String(overall.avgPosition),
      note: "1 = best",
    },
    {
      label: "Citation rate",
      help: "Share of answers that cite your site as a source.",
      value: percent(overall.citationRate),
    },
    {
      label: "Brand rank",
      help: "Your place among tracked brands by visibility this period. 1 = most visible.",
      value: brandRank ? `#${brandRank.position}` : "—",
      note: brandRank ? `of ${brandRank.brands} tracked brands` : undefined,
    },
  ];

  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((card) => (
          <div
            key={card.label}
            className="rounded-lg border bg-card p-4 border-border"
          >
            <p className="text-xs text-muted-foreground">
              <HelpLabel label={card.label} helpText={card.help} />
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {card.value}
            </p>
            {card.note ? (
              <p className="text-xs text-muted-foreground">{card.note}</p>
            ) : null}
          </div>
        ))}
      </div>
      {excludedAnswers > 0 ? (
        <p className="text-xs text-muted-foreground">
          {excludedAnswers} failed collections excluded
        </p>
      ) : null}
    </div>
  );
}
