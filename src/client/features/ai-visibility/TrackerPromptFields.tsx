import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import Papa from "papaparse";
import { Plus, Loader2, Sparkles } from "lucide-react";
import { generateAiVisibilityPrompts } from "@/serverFunctions/ai-visibility";
import { AiQueryError } from "./shared";
import { toast } from "sonner";
import { Button } from "@/client/components/ui/button";
import { Field, FieldLabel } from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import type { AiPromptBasis } from "@/shared/ai-research-source";
import { aiNoAnswerLabel, type AiTrackerState } from "@/shared/ai-visibility";
import type { AiPromptScore } from "@/shared/ai-prompt-opportunity";
import { formatCompactNumber } from "@/client/features/keywords/utils";
import {
  MAX_PROMPTS_PER_ADDITION,
  type TrackerDraft,
} from "./TrackerTrackingFields";
import { TopicField } from "./TopicField";

export function TrackerPromptFields({
  projectId,
  state,
  value,
  onChange,
  onGeneratingChange,
}: {
  projectId: string;
  state: AiTrackerState;
  value: TrackerDraft;
  onChange: (value: TrackerDraft) => void;
  onGeneratingChange: (pending: boolean) => void;
}) {
  const promptsId = useId();
  const group = value.topic;
  const topicPrompts = state.prompts.filter(
    (prompt) => !prompt.archived && prompt.topic === group.name,
  );
  const [basisByPrompt, setBasisByPrompt] = useState<
    Record<string, AiPromptBasis>
  >({});
  const [scoreByPrompt, setScoreByPrompt] = useState<
    Record<string, AiPromptScore>
  >({});
  const generate = useMutation({
    mutationFn: () =>
      generateAiVisibilityPrompts({
        data: {
          projectId,
          topic: group.name.trim() || undefined,
          excludePrompts: group.prompts,
          locationCode: value.locationCode,
          languageCode: value.languageCode,
        },
      }),
    onMutate: () => onGeneratingChange(true),
    onSettled: () => onGeneratingChange(false),
    onSuccess: (suggestions) => {
      const entered = group.prompts.filter((text) => text.trim());
      const accepted = suggestions.prompts.slice(
        0,
        MAX_PROMPTS_PER_ADDITION - entered.length,
      );
      setBasisByPrompt((current) => ({
        ...current,
        ...Object.fromEntries(
          suggestions.basedOn.map((basis) => [basis.prompt.trim(), basis]),
        ),
      }));
      setScoreByPrompt((current) => ({
        ...current,
        ...Object.fromEntries(
          suggestions.scores.map((score) => [score.prompt.trim(), score]),
        ),
      }));
      onChange({
        ...value,
        topic: { name: suggestions.topic, prompts: [...entered, ...accepted] },
      });
    },
  });
  const update = (change: Partial<typeof group>) =>
    onChange({ ...value, topic: { ...group, ...change } });
  const insightLine = (text: string) => {
    const basis = basisByPrompt[text.trim()];
    const score = scoreByPrompt[text.trim()];
    const volume = basis
      ? `${formatCompactNumber(basis.searchVolume)} Google searches/mo (“${basis.keyword}”)`
      : null;
    if (!score) return volume && `Based on ${volume}`;
    if (score.score === null || score.overviewShown === null)
      return ["AI Overview not checked", volume].filter(Boolean).join(" · ");
    const parts = [`Opportunity ${score.score}`];
    if (!score.overviewShown) {
      parts.push(aiNoAnswerLabel("google_ai_overview"));
    } else {
      parts.push("AI Overview shown");
      const competitors = score.competitorsMentioned ?? 0;
      parts.push(
        `${competitors} competitor${competitors === 1 ? "" : "s"} mentioned, ${score.competitorsCited ?? 0} cited`,
      );
      parts.push(
        `You: ${score.ownCited ? "cited" : score.ownMentioned ? "mentioned" : "absent"}`,
      );
    }
    if (volume) parts.push(volume);
    return parts.join(" · ");
  };
  const insertPrompts = (index: number, prompts: string[]) => {
    const after = group.prompts.slice(index + 1).filter((text) => text.trim());
    const accepted = prompts.slice(
      0,
      MAX_PROMPTS_PER_ADDITION - index - after.length,
    );
    const next = [...group.prompts.slice(0, index), ...accepted, ...after];
    while (next.length < 3) next.push("");
    update({ prompts: next });
    if (accepted.length < prompts.length)
      toast.info(`Added ${accepted.length} prompts`);
  };
  return (
    <section className="space-y-4">
      <TopicField
        topics={state.topics}
        value={group.name}
        onChange={(name) => update({ name })}
      />
      {topicPrompts.length > 0 &&
        topicPrompts.every((prompt) => prompt.paused) && (
          <p className="text-xs text-muted-foreground">
            Every prompt in this topic is paused. Prompts you add here will
            still run.
          </p>
        )}
      <Field aria-label="Prompts to track">
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={`${promptsId}-0`}>Prompts to track</FieldLabel>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              generate.isPending ||
              group.prompts.filter((text) => text.trim()).length >=
                MAX_PROMPTS_PER_ADDITION
            }
            onClick={() => generate.mutate()}
          >
            {generate.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            {generate.isPending ? "Generating…" : "Generate"}
          </Button>
        </div>
        <div className="space-y-2">
          {group.prompts.map((text, index) => {
            const line = insightLine(text);
            return (
              <div key={index} className="space-y-1">
                <Input
                  id={`${promptsId}-${index}`}
                  aria-label={`Prompt ${index + 1}`}
                  placeholder={`Prompt ${index + 1}`}
                  value={text}
                  onChange={(event) =>
                    update({
                      prompts: group.prompts.map((prompt, position) =>
                        position === index ? event.target.value : prompt,
                      ),
                    })
                  }
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData("text/plain");
                    if (!/[\r\n\t]/.test(pasted)) return;
                    event.preventDefault();
                    const cells = pasted.includes("\t")
                      ? Papa.parse<string[]>(pasted, {
                          delimiter: "\t",
                          skipEmptyLines: true,
                        }).data.flat()
                      : pasted.split(/\r\n|\n|\r/);
                    const prompts = cells
                      .map((prompt) => prompt.trim())
                      .filter(Boolean);
                    if (prompts.length) insertPrompts(index, prompts);
                  }}
                  data-ph-mask
                />
                {line && (
                  <p className="text-xs text-muted-foreground">{line}</p>
                )}
              </div>
            );
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-end w-auto!"
          disabled={group.prompts.length >= MAX_PROMPTS_PER_ADDITION}
          onClick={() => update({ prompts: [...group.prompts, ""] })}
        >
          <Plus /> Add prompt
        </Button>
      </Field>
      {generate.isError && <AiQueryError error={generate.error} />}
    </section>
  );
}
