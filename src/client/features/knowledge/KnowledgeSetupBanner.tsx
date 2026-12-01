import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/client/components/ui/button";

/** Guides a new project through the knowledge base setup, one step at a time. */
export function KnowledgeSetupBanner({
  profileComplete,
  catalogCount,
  coveredCatalogCount,
  onOpenProfile,
  onCreateCatalogs,
  creatingCatalogs,
}: {
  profileComplete: boolean;
  catalogCount: number;
  coveredCatalogCount: number;
  onOpenProfile: () => void;
  onCreateCatalogs: () => void;
  creatingCatalogs?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);

  const catalogsCreated = catalogCount > 0;
  const checklistsClosed =
    catalogsCreated && coveredCatalogCount === catalogCount;
  if (dismissed || (profileComplete && checklistsClosed)) return null;

  const steps = [
    { label: "Complete the company profile", done: profileComplete },
    { label: "Create catalogs", done: catalogsCreated },
    { label: "Close the checklists", done: checklistsClosed },
  ];
  const current = steps.findIndex((step) => !step.done);

  return (
    <div className="flex items-center gap-3 rounded-md border bg-muted/40 px-3 py-2">
      <ol className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {steps.map((step, index) => (
          <li
            key={step.label}
            aria-current={index === current ? "step" : undefined}
            className={
              index === current
                ? "flex items-center gap-1.5 font-medium text-primary"
                : "flex items-center gap-1.5 text-muted-foreground"
            }
          >
            {step.done ? (
              <Check className="size-3.5" />
            ) : (
              <span className="text-xs tabular-nums">{index + 1}</span>
            )}
            {step.label}
          </li>
        ))}
      </ol>
      {current === 0 && (
        <Button size="sm" variant="outline" onClick={onOpenProfile}>
          Open profile
        </Button>
      )}
      {current === 1 && (
        <Button
          size="sm"
          variant="outline"
          disabled={creatingCatalogs}
          onClick={onCreateCatalogs}
        >
          {creatingCatalogs ? "Creating..." : "Create catalogs"}
        </Button>
      )}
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
