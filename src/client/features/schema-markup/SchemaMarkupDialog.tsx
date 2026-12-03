import { Download, Sparkles } from "lucide-react";
import { CopyButton } from "@/client/components/CopyButton";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { downloadFile } from "@/client/lib/download";
import {
  SCHEMA_REASON_TEXT,
  type SchemaRecommendationView,
} from "@/types/schemas/schemaMarkup";

/** Render it only while it is open. Without markup it offers to generate it. */
export function SchemaMarkupDialog({
  recommendation,
  filename,
  generating,
  onGenerate,
  onClose,
}: {
  recommendation: SchemaRecommendationView;
  filename: string;
  generating: boolean;
  onGenerate: () => void;
  onClose: () => void;
}) {
  const { schemaType, stage, generatedMarkup } = recommendation;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{schemaType} markup</DialogTitle>
          <DialogDescription>
            {stage === "resolved"
              ? "This recommendation is resolved. There is nothing left to do."
              : generatedMarkup
                ? "Add this to your site, then mark it deployed to re-check."
                : SCHEMA_REASON_TEXT[recommendation.reasonKey]}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm break-all text-muted-foreground">
          {recommendation.pageUrl ?? `Whole site · ${recommendation.domain}`}
        </p>
        {generatedMarkup && (
          <SchemaMarkupOutput
            markup={generatedMarkup}
            instructions={recommendation.instructions}
            filename={filename}
          />
        )}
        {stage === "generate" && (
          <DialogFooter>
            <Button pending={generating} onClick={onGenerate}>
              <Sparkles data-icon="inline-start" />
              Generate
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SchemaMarkupOutput({
  markup,
  instructions,
  filename,
}: {
  markup: string;
  instructions: string[];
  filename: string;
}) {
  return (
    <>
      <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">
        {markup}
      </pre>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        {instructions.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="flex justify-end gap-2">
        <CopyButton
          value={markup}
          successMessage="Markup copied"
          label="Copy code"
        />
        <Button
          variant="outline"
          size="xs"
          onClick={() => downloadFile(markup, filename, "text/html")}
        >
          <Download data-icon="inline-start" />
          Download
        </Button>
      </div>
    </>
  );
}
