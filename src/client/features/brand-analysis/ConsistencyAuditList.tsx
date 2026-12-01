import { EmptyState } from "@/client/components/EmptyState";
import { EngineLabel } from "@/client/features/ai-visibility/EngineLabel";
import type { BrandAnalysisStatementView } from "@/types/schemas/brandAnalysis";

/** AI statements about the brand that contradict its own facts. */
export function ConsistencyAuditList({
  statements,
  hasMentions,
}: {
  statements: BrandAnalysisStatementView[];
  /** False when no answers mention the brand, so there is nothing to audit. */
  hasMentions: boolean;
}) {
  if (statements.length === 0) {
    return hasMentions ? (
      <EmptyState
        variant="plain"
        title="No contradictions found"
        description="Statements AI engines made about your brand match your project facts."
      />
    ) : (
      <EmptyState
        variant="plain"
        title="No mentions of your brand to audit"
        description="The consistency audit checks what AI engines say once tracking runs mention your brand."
      />
    );
  }
  return (
    <ul className="space-y-3">
      {statements.map((item) => (
        <li key={item.id} className="space-y-1 rounded-md border p-3 text-sm">
          <blockquote className="border-l-2 pl-3 italic">
            {item.statement}
          </blockquote>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <EngineLabel engine={item.engine} />
            <span>{item.prompt}</span>
          </p>
          <p>
            <span className="font-medium">
              Conflicts with {item.conflictsWithLabel}:
            </span>{" "}
            {item.conflictsWith}
          </p>
          <p className="text-muted-foreground">{item.explanation}</p>
        </li>
      ))}
    </ul>
  );
}
