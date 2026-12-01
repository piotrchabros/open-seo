import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { GateCard } from "@/client/components/GateCard";
import {
  FIT_LABELS,
  HEALTH_FACTOR_LABELS,
  HEALTH_LABELS,
  PRIORITY_LABELS,
  PROMPT_FIT,
  PROMPT_HEALTH,
  type PromptIntelligence,
} from "@/shared/prompt-intelligence";

function SummaryCard({
  label,
  value,
  children,
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card p-4 border-border">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {children ? (
        <p className="text-xs text-muted-foreground">{children}</p>
      ) : null}
    </div>
  );
}

export function PromptIntelligenceSummary({
  summary,
  ratingsAvailable,
}: Pick<PromptIntelligence, "summary" | "ratingsAvailable">) {
  const { priority, health, fit, count, awaiting } = summary;
  const rounded = priority === null ? null : Math.round(priority);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {ratingsAvailable ? (
        <>
          <SummaryCard
            label="Business priority"
            value={priority === null ? "—" : priority}
          >
            {rounded === null ? null : (PRIORITY_LABELS[rounded] ?? null)}
          </SummaryCard>
          <SummaryCard
            label="Prompt health"
            value={PROMPT_HEALTH.map((key) => health[key]).join(" / ")}
          >
            {PROMPT_HEALTH.map((key) => HEALTH_LABELS[key]).join(" / ")}
            {health.topFactor
              ? ` · Main issue: ${HEALTH_FACTOR_LABELS[health.topFactor]}`
              : null}
          </SummaryCard>
          <SummaryCard
            label="Fit to business"
            value={PROMPT_FIT.map((key) => fit[key]).join(" / ")}
          >
            {PROMPT_FIT.map((key) => FIT_LABELS[key]).join(" / ")}
          </SummaryCard>
        </>
      ) : (
        <GateCard
          className="sm:col-span-2 lg:col-span-3"
          icon={KeyRound}
          tone="warning"
          title="Ratings need an AI model key"
          description={
            <p>
              Priority, health and fit are rated by an AI model through
              OpenRouter.
            </p>
          }
          actions={
            <Link
              className="text-sm underline underline-offset-2 hover:text-foreground"
              to="/help/openrouter-api-key"
            >
              OpenRouter API key setup guide
            </Link>
          }
        />
      )}
      <SummaryCard label="Prompts in set" value={count}>
        {ratingsAvailable && awaiting > 0
          ? `${awaiting} awaiting rating`
          : null}
      </SummaryCard>
    </div>
  );
}
