import { useState } from "react";
import { z } from "zod";
import { Button } from "@/client/components/ui/button";
import { Label } from "@/client/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import {
  CONTENT_STYLES,
  CONTENT_STYLE_KEYS,
  type ContentStyleKey,
} from "@/shared/content-styles";
import { useSaveContentStep } from "../queries";
import { WizardFooter, type WizardStepProps } from "./WizardFooter";

export function StyleStep({
  projectId,
  item,
  onBack,
  onNext,
}: WizardStepProps) {
  const [style, setStyle] = useState<ContentStyleKey>(item.style);
  const save = useSaveContentStep(projectId, item.id);

  const next = async () => {
    if (style !== item.style) await save.mutateAsync({ step: "style", style });
    onNext();
  };

  return (
    <div className="space-y-4">
      <RadioGroup
        value={style}
        onValueChange={(value) => {
          const parsed = z.enum(CONTENT_STYLE_KEYS).safeParse(value);
          if (parsed.success) setStyle(parsed.data);
        }}
        className="sm:grid-cols-2"
      >
        {CONTENT_STYLE_KEYS.map((key) => (
          <Label
            key={key}
            className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-data-checked:border-primary has-data-checked:bg-primary/5"
          >
            <RadioGroupItem value={key} className="mt-0.5" />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">
                {CONTENT_STYLES[key].label}
              </span>
              <span className="block text-sm font-normal text-muted-foreground">
                {CONTENT_STYLES[key].description}
              </span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      <WizardFooter onBack={onBack}>
        <Button pending={save.isPending} onClick={() => void next()}>
          Next
        </Button>
      </WizardFooter>
    </div>
  );
}
