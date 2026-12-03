import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { BackLink, PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Badge } from "@/client/components/ui/badge";
import { cn } from "cn";
import {
  CONTENT_WIZARD_STEPS,
  type ContentItemView,
  type ContentWizardStep,
} from "@/types/schemas/content";
import { STATUS_LABELS } from "../libraryLabels";
import { contentItemQueryOptions } from "../queries";
import { ArticleStep } from "./ArticleStep";
import { BriefStep } from "./BriefStep";
import { KnowledgeStep } from "./KnowledgeStep";
import { PromptStep } from "./PromptStep";
import { RevisionStatus } from "./RevisionStatus";
import { StyleStep } from "./StyleStep";
import type { WizardStepProps } from "./WizardFooter";

const STEP_LABELS: Record<ContentWizardStep, string> = {
  prompt: "Prompt",
  knowledge: "Knowledge",
  style: "Style",
  brief: "Brief",
  article: "Article",
};

const STEP_COMPONENTS: Record<
  ContentWizardStep,
  (props: WizardStepProps) => React.ReactNode
> = {
  prompt: PromptStep,
  knowledge: KnowledgeStep,
  style: StyleStep,
  brief: BriefStep,
  article: ArticleStep,
};

function defaultStep(item: ContentItemView): ContentWizardStep {
  const written =
    item.generationStatus !== null ||
    (item.latest !== null && item.latest.kind !== "source_import");
  return written ? "article" : "prompt";
}

function StatusBadge({ item }: { item: ContentItemView }) {
  if (item.generationStatus === "failed") {
    return <Badge variant="destructive">Generation failed</Badge>;
  }
  if (item.generationStatus) {
    return <Badge variant="info">Generating…</Badge>;
  }
  return <Badge variant="secondary">{STATUS_LABELS[item.status]}</Badge>;
}

export function WizardShell({
  projectId,
  itemId,
  step,
  onStepChange,
}: {
  projectId: string;
  itemId: string;
  step: ContentWizardStep | undefined;
  onStepChange: (step: ContentWizardStep) => void;
}) {
  const itemQuery = useQuery(contentItemQueryOptions(projectId, itemId));
  return (
    <QueryState query={itemQuery} errorFallback="Could not load this article.">
      {(item) => (
        <WizardBody
          projectId={projectId}
          item={item}
          step={step ?? defaultStep(item)}
          onStepChange={onStepChange}
        />
      )}
    </QueryState>
  );
}

function WizardBody({
  projectId,
  item,
  step,
  onStepChange,
}: {
  projectId: string;
  item: ContentItemView;
  step: ContentWizardStep;
  onStepChange: (step: ContentWizardStep) => void;
}) {
  const index = CONTENT_WIZARD_STEPS.indexOf(step);
  const previous = CONTENT_WIZARD_STEPS[index - 1];
  const next = CONTENT_WIZARD_STEPS[index + 1];
  const Step = STEP_COMPONENTS[step];
  const { used, limit } = item.knowledgeBudget;

  return (
    <div className="space-y-6">
      <PageHeader
        backLink={
          <BackLink to="/p/$projectId/content" params={{ projectId }}>
            Library
          </BackLink>
        }
        title={item.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge item={item} />
            <RevisionStatus item={item} />
            {limit !== null && (
              <span className="tabular-nums">
                Knowledge: {used.toLocaleString()} / {limit.toLocaleString()}{" "}
                characters
              </span>
            )}
          </span>
        }
      />
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-muted/40 px-3 py-2 text-sm">
        {CONTENT_WIZARD_STEPS.map((key, i) => (
          <li key={key}>
            <button
              type="button"
              aria-current={i === index ? "step" : undefined}
              onClick={() => onStepChange(key)}
              className={cn(
                "flex cursor-pointer items-center gap-1.5",
                i === index
                  ? "font-medium text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {i < index ? (
                <Check className="size-3.5" />
              ) : (
                <span className="text-xs tabular-nums">{i + 1}</span>
              )}
              {STEP_LABELS[key]}
            </button>
          </li>
        ))}
      </ol>
      <Step
        projectId={projectId}
        item={item}
        onBack={previous ? () => onStepChange(previous) : null}
        onNext={() => next && onStepChange(next)}
      />
    </div>
  );
}
