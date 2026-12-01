import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import type { ContentLibraryRow } from "@/types/schemas/content";

const STEPS = [
  { key: "generate", label: "Generate" },
  { key: "publish", label: "Publish" },
  { key: "index", label: "Index" },
  { key: "track", label: "Track citations" },
] as const;

function currentStep(library: ContentLibraryRow[]) {
  const written = library.some((row) => row.status !== "brief");
  if (!written) return 0;
  const live = library.filter(
    (row) => row.status === "published" || row.status === "tracked",
  );
  if (live.length === 0) return 1;
  const needsIndexing = live.some(
    (row) =>
      row.indexState === null ||
      row.indexState === "not_indexed" ||
      row.indexState === "unknown",
  );
  return needsIndexing ? 2 : 3;
}

/** Shows where the library is in the generate, publish, index, track loop. */
export function ContentLoopBanner({
  library,
}: {
  library: ContentLibraryRow[];
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const current = currentStep(library);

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
