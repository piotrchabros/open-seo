import { useId, useState, type ReactNode } from "react";
import { FormDialog } from "@/client/components/FormDialog";
import { Button } from "@/client/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/client/components/ui/combobox";
import { Field, FieldLabel } from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import type { ContentTopicAction } from "@/types/schemas/contentPlan";
import { useUpdateTopic } from "../queries";
import type { TopicRow } from "./labels";

/** The dialog of one topic change. It stays open while the change is saved. */
export function TopicDialog({
  title,
  submitLabel,
  destructive = false,
  disabled,
  pending,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  destructive?: boolean;
  disabled: boolean;
  pending: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  return (
    <FormDialog
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={destructive ? "destructive" : "default"}
            disabled={disabled}
            pending={pending}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !pending) onSubmit();
        }}
      >
        {children}
      </form>
    </FormDialog>
  );
}

export function NameField({
  value,
  onChange,
}: {
  value: string;
  onChange: (name: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Name</FieldLabel>
      <Input
        id={id}
        maxLength={120}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        data-ph-mask
      />
    </Field>
  );
}

/** A searchable picker of the topics that can take keywords. */
export function TopicPicker({
  topics,
  value,
  onChange,
}: {
  topics: TopicRow[];
  value: TopicRow | null;
  onChange: (topicId: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Topic</FieldLabel>
      <Combobox
        items={topics.filter(
          (topic) => topic.status === "active" || topic.status === "accepted",
        )}
        value={value}
        itemToStringLabel={(topic) => topic.name}
        onValueChange={(topic) => {
          if (topic) onChange(topic.id);
        }}
      >
        <ComboboxInput
          id={id}
          className="w-full"
          placeholder="Search topics"
          data-ph-mask
        />
        <ComboboxContent>
          <ComboboxEmpty>No topics match.</ComboboxEmpty>
          <ComboboxList>
            {(topic: TopicRow) => (
              <ComboboxItem key={topic.id} value={topic} data-ph-mask>
                {topic.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

/** Moves keywords to another topic, into a new one, or to the set-aside list. */
export function KeywordMoveDialog({
  projectId,
  keywordIds,
  topics,
  onClose,
  onDone,
  allowSetAside,
}: {
  projectId: string;
  keywordIds: string[];
  topics: TopicRow[];
  onClose: () => void;
  onDone: () => void;
  allowSetAside: boolean;
}) {
  const update = useUpdateTopic(projectId);
  const [kind, setKind] = useState("existing");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const target = topics.find((topic) => topic.id === targetId) ?? null;

  let action: ContentTopicAction | null = null;
  if (kind === "new" && name.trim()) {
    action = { type: "split", keywordIds, name: name.trim() };
  } else if (kind === "existing" && target) {
    action = { type: "moveKeywords", keywordIds, topicId: target.id };
  } else if (kind === "aside") {
    action = { type: "moveKeywords", keywordIds, topicId: null };
  }

  const options = [
    { value: "existing", label: "An existing topic" },
    { value: "new", label: "A new topic" },
    ...(allowSetAside ? [{ value: "aside", label: "Set aside" }] : []),
  ];

  return (
    <TopicDialog
      title={`Move ${keywordIds.length} keyword${keywordIds.length === 1 ? "" : "s"} to`}
      submitLabel="Move"
      disabled={!action}
      pending={update.isPending}
      onSubmit={() => {
        if (action) update.mutate(action, { onSuccess: onDone });
      }}
      onClose={onClose}
    >
      <RadioGroup
        aria-label="Move to"
        value={kind}
        onValueChange={(value) => setKind(String(value))}
      >
        {options.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <RadioGroupItem value={option.value} />
            {option.label}
          </label>
        ))}
      </RadioGroup>
      {kind === "existing" ? (
        <TopicPicker topics={topics} value={target} onChange={setTargetId} />
      ) : null}
      {kind === "new" ? <NameField value={name} onChange={setName} /> : null}
    </TopicDialog>
  );
}
