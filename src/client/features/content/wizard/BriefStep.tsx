import { Markdown } from "@/client/components/Markdown";
import { Button } from "@/client/components/ui/button";
import { useAppForm } from "@/client/components/form/useAppForm";
import { defaultContentBrief } from "@/shared/content-styles";
import { useSaveContentStep } from "../queries";
import { WizardFooter, type WizardStepProps } from "./WizardFooter";

export function BriefStep(props: WizardStepProps) {
  const { item, onBack, onNext } = props;
  if (item.origin === "optimize") {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Optimizing keeps your page's structure and meaning. The next step
          rewrites it to pass more readiness checks, and lists every change.
        </p>
        {item.brief && (
          <div className="rounded-md border p-3 text-sm">
            <Markdown>{item.brief.bodyMarkdown}</Markdown>
          </div>
        )}
        <WizardFooter onBack={onBack}>
          <Button onClick={onNext}>Next</Button>
        </WizardFooter>
      </div>
    );
  }
  return <BriefForm {...props} />;
}

function BriefForm({ projectId, item, onBack, onNext }: WizardStepProps) {
  const save = useSaveContentStep(projectId, item.id);
  const initial =
    item.brief?.bodyMarkdown ??
    defaultContentBrief(
      item,
      item.style,
      item.sources.map((source) => source.title),
    );
  const form = useAppForm({
    defaultValues: { brief: initial },
    onSubmit: async ({ value }) => {
      if (value.brief !== initial || !item.brief) {
        await save.mutateAsync({ step: "brief", briefMarkdown: value.brief });
      }
      onNext();
    },
  });

  return (
    <form.AppForm>
      <form.Form id="content-brief" className="space-y-4">
        <form.AppField name="brief">
          {(field) => (
            <field.TextareaField
              label="Brief"
              description="The outline and instructions the article is written from. Edit anything."
              rows={16}
              maxLength={20_000}
              className="font-mono text-sm"
            />
          )}
        </form.AppField>
        <WizardFooter onBack={onBack}>
          <form.SubmitButton>Next</form.SubmitButton>
        </WizardFooter>
      </form.Form>
    </form.AppForm>
  );
}
