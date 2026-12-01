import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import type { ContentItemView } from "@/types/schemas/content";

/** Props every wizard step takes; onBack is null on the first step. */
export type WizardStepProps = {
  projectId: string;
  item: ContentItemView;
  onBack: (() => void) | null;
  onNext: () => void;
};

/** Back on the left, the step's own actions on the right. */
export function WizardFooter({
  onBack,
  children,
}: {
  onBack: (() => void) | null;
  children?: ReactNode;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      {onBack ? (
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" /> Back
        </Button>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
