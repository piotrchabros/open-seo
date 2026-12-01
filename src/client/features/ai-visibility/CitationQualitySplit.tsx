import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import { AI_CITATION_QUALITY_LABELS } from "@/shared/ai-visibility";
import type { AiCitationQualitySplit } from "@/shared/ai-visibility-metrics";

const SEGMENTS = [
  {
    key: "primary",
    label: AI_CITATION_QUALITY_LABELS.primary,
    color: "bg-success",
  },
  {
    key: "supporting",
    label: AI_CITATION_QUALITY_LABELS.supporting,
    color: "bg-primary",
  },
  {
    key: "passing",
    label: AI_CITATION_QUALITY_LABELS.passing,
    color: "bg-muted-foreground",
  },
  { key: "unassessed", label: "Not assessed", color: "bg-border" },
] as const;

export function CitationQualitySplit({
  projectId,
  split,
  citations,
}: {
  projectId: string;
  split: AiCitationQualitySplit;
  citations: number;
}) {
  const access = useSamAccess(projectId);

  if (access.status === "setup") {
    return (
      <EmptyState
        variant="plain"
        title="Citation quality needs an AI model key"
        description={
          <>
            Add an OpenRouter key to analyse how answers use your site as a
            source. See the{" "}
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
  if (citations === 0) {
    return (
      <EmptyState
        variant="plain"
        title="Your site is not cited in analysed answers."
      />
    );
  }

  const total = SEGMENTS.reduce((sum, s) => sum + split[s.key], 0);
  return (
    <div className="space-y-3">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        {SEGMENTS.map((s) =>
          split[s.key] > 0 ? (
            <div
              key={s.key}
              className={s.color}
              style={{ width: `${(split[s.key] / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {SEGMENTS.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${s.color}`} />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="tabular-nums">{split[s.key]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
