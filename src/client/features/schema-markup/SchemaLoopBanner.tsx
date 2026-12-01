import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import {
  SCHEMA_OPEN_STAGES,
  type SchemaRecommendationView,
} from "@/types/schemas/schemaMarkup";

const STEPS = [
  { key: "check", label: "Check" },
  { key: "generate", label: "Generate" },
  { key: "deploy", label: "Deploy" },
  { key: "recheck", label: "Re-check" },
] as const;

/** Shows where the highest-priority open recommendation is in the loop. */
export function SchemaLoopBanner({
  recommendations,
}: {
  recommendations: SchemaRecommendationView[];
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const top = recommendations
    .filter((rec) => SCHEMA_OPEN_STAGES.some((stage) => stage === rec.stage))
    .reduce<
      SchemaRecommendationView | undefined
    >((best, rec) => (best && best.priority >= rec.priority ? best : rec), undefined);
  const current = STEPS.findIndex(
    (step) => step.key === (top?.stage ?? "check"),
  );

  return (
    <div className="flex items-center gap-3 rounded-md border bg-muted/40 px-3 py-2">
      <ol className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {STEPS.map((step, index) => (
          <li
            key={step.key}
            aria-current={index === current ? "step" : undefined}
            className={
              index === current
                ? "flex items-center gap-1.5 font-medium text-primary"
                : "flex items-center gap-1.5 text-muted-foreground"
            }
          >
            {index < current ? (
              <Check className="size-3.5" />
            ) : (
              <span className="text-xs tabular-nums">{index + 1}</span>
            )}
            {step.label}
          </li>
        ))}
      </ol>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss"
        onClick={() => setDismissed(true)}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}
