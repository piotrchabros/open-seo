import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import type { AiSentimentSplit } from "@/shared/ai-visibility-metrics";

const SEGMENTS = [
  { key: "positive", label: "Positive", color: "bg-success" },
  { key: "neutral", label: "Neutral", color: "bg-muted-foreground" },
  { key: "negative", label: "Negative", color: "bg-destructive" },
  { key: "unassessed", label: "Not assessed", color: "bg-border" },
] as const;

export function SentimentSplit({
  projectId,
  sentiment,
  mentions,
}: {
  projectId: string;
  sentiment: AiSentimentSplit;
  mentions: number;
}) {
  const access = useSamAccess(projectId);

  if (access.status === "setup") {
    return (
      <EmptyState
        variant="plain"
        title="Sentiment needs an AI model key"
        description={
          <>
            Add an OpenRouter key to analyse how answers describe your brand.
            See the{" "}
            <Link
              className="underline underline-offset-2 hover:text-foreground"
              to="/help/openrouter-api-key"
            >
              OpenRouter API key setup guide
            </Link>
            .
          </>
        }
      />
    );
  }
  if (mentions === 0) {
    return (
      <EmptyState
        variant="plain"
        title="Brand not mentioned in analysed answers."
      />
    );
  }

  const total = SEGMENTS.reduce((sum, s) => sum + sentiment[s.key], 0);
  return (
    <div className="space-y-3">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        {SEGMENTS.map((s) =>
          sentiment[s.key] > 0 ? (
            <div
              key={s.key}
              className={s.color}
              style={{ width: `${(sentiment[s.key] / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {SEGMENTS.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${s.color}`} />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="tabular-nums">{sentiment[s.key]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Compact inline counts for table cells; zero buckets are left out. */
export function SentimentCounts({
  sentiment,
}: {
  sentiment: AiSentimentSplit;
}) {
  const parts = (["positive", "neutral", "negative"] as const)
    .filter((key) => sentiment[key] > 0)
    .map((key) => `${sentiment[key]} ${key}`);
  return (
    <span className="whitespace-nowrap text-xs text-muted-foreground">
      {parts.length > 0 ? parts.join(" · ") : "—"}
    </span>
  );
}
