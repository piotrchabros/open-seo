import { Link } from "@tanstack/react-router";
import { CopyButton } from "@/client/components/CopyButton";
import { Button } from "@/client/components/ui/button";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { useSaveContentStep } from "../queries";
import { WizardFooter, type WizardStepProps } from "./WizardFooter";

const PREVIEW_CHARS = 600;

export function PromptStep({
  projectId,
  item,
  onBack,
  onNext,
}: WizardStepProps) {
  const save = useSaveContentStep(projectId, item.id);
  const proposed = item.proposedPrompt;

  return (
    <div className="space-y-4">
      {item.origin === "optimize" ? (
        <OptimizePreview item={item} />
      ) : item.promptId && item.prompt ? (
        <section className="space-y-1">
          <h2 className="text-sm font-medium text-muted-foreground">
            Monitored prompt
          </h2>
          <Link
            className="text-base font-medium underline-offset-2 hover:underline"
            to="/p/$projectId/ai-visibility/prompts/$promptId"
            params={{ projectId, promptId: item.promptId }}
          >
            {item.prompt}
          </Link>
          <p className="text-sm text-muted-foreground">
            The article is written to be cited when people ask this.
          </p>
        </section>
      ) : proposed ? (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            Suggested prompt to track
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-base font-medium">
            {proposed}
            <CopyButton value={proposed} successMessage="Prompt copied" />
          </p>
          <p className="text-sm text-muted-foreground">
            Your title is not tracked yet. Accept adds this prompt to Prompt
            Tracking, so you can see whether the article earns citations.
            Scheduled checks use credits.
          </p>
          <Button
            size="sm"
            onClick={() => save.mutate({ step: "prompt" })}
            disabled={save.isPending}
          >
            Accept and track
          </Button>
          {save.isError && (
            <p className="text-sm text-destructive">
              {getStandardErrorMessage(
                save.error,
                "Could not add the prompt to tracking.",
              )}
            </p>
          )}
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">No prompt linked.</p>
      )}
      <WizardFooter onBack={onBack}>
        <Button onClick={onNext}>Next</Button>
      </WizardFooter>
    </div>
  );
}

function OptimizePreview({ item }: Pick<WizardStepProps, "item">) {
  const text = item.latest?.bodyMarkdown ?? "";
  return (
    <section className="space-y-2">
      <h2 className="text-base font-medium">{item.title}</h2>
      {item.readiness && (
        <p className="text-sm text-muted-foreground">
          {item.readiness.before.passed}/{item.readiness.before.applicable}{" "}
          checks pass today.
        </p>
      )}
      {text && (
        <p className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm">
          {text.length > PREVIEW_CHARS
            ? `${text.slice(0, PREVIEW_CHARS)}…`
            : text}
        </p>
      )}
    </section>
  );
}
