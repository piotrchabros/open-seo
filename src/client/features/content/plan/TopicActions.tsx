import { useState } from "react";
import { Button } from "@/client/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { useUpdateTopic } from "../queries";
import { useAcceptTopics, useRemovePlanItem } from "./planQueries";
import { NameField, TopicDialog, TopicPicker } from "./KeywordMoveDialog";
import type { TopicRow } from "./labels";
import { WriteButton } from "./WriteButton";

function RenameDialog({
  projectId,
  topic,
  onClose,
}: {
  projectId: string;
  topic: TopicRow;
  onClose: () => void;
}) {
  const update = useUpdateTopic(projectId);
  const [name, setName] = useState(topic.name);
  return (
    <TopicDialog
      title="Rename topic"
      submitLabel="Save"
      disabled={!name.trim()}
      pending={update.isPending}
      onSubmit={() =>
        update.mutate(
          { type: "rename", topicId: topic.id, name: name.trim() },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    >
      <NameField value={name} onChange={setName} />
    </TopicDialog>
  );
}

function MergeDialog({
  projectId,
  topic,
  topics,
  disabled,
  onClose,
}: {
  projectId: string;
  topic: TopicRow;
  topics: TopicRow[];
  disabled: boolean;
  onClose: () => void;
}) {
  const update = useUpdateTopic(projectId);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [keepActionId, setKeepActionId] = useState<string | null>(null);
  // An accepted topic merges only into accepted ones, so the plan stays whole.
  const others = topics.filter(
    (other) =>
      other.id !== topic.id &&
      (topic.status !== "accepted" || other.status === "accepted"),
  );
  const target = others.find((other) => other.id === targetId) ?? null;
  // Only one action can stay with the merged topic, so the person names it.
  const choices =
    target?.actionId && topic.actionId
      ? [
          { actionId: target.actionId, name: target.name },
          { actionId: topic.actionId, name: topic.name },
        ]
      : [];
  const kept = choices.find((choice) => choice.actionId === keepActionId);

  return (
    <TopicDialog
      title="Merge into another topic"
      submitLabel="Merge"
      destructive
      disabled={disabled || !target || (choices.length > 0 && !kept)}
      pending={update.isPending}
      onSubmit={() => {
        if (!target) return;
        update.mutate(
          {
            type: "merge",
            topicId: topic.id,
            intoTopicId: target.id,
            keepActionId: kept?.actionId,
          },
          { onSuccess: onClose },
        );
      }}
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        All keywords of <span data-ph-mask>{topic.name}</span> move to the topic
        you choose. Merging is final and cannot be undone.
      </p>
      {topic.status === "accepted" ? (
        <p className="text-sm text-muted-foreground">
          This topic is in the plan, so you can merge it only into another
          accepted topic.
        </p>
      ) : null}
      <TopicPicker topics={others} value={target} onChange={setTargetId} />
      {choices.length > 0 ? (
        <div className="space-y-2 text-sm">
          <p>Both topics have an action. Which one should the topic keep?</p>
          <RadioGroup
            aria-label="Action to keep"
            value={kept?.actionId ?? null}
            onValueChange={(value) => setKeepActionId(String(value))}
          >
            {choices.map((choice) => (
              <label
                key={choice.actionId}
                className="flex items-center gap-2"
                data-ph-mask
              >
                <RadioGroupItem value={choice.actionId} />
                The action of {choice.name}
              </label>
            ))}
          </RadioGroup>
        </div>
      ) : null}
    </TopicDialog>
  );
}

/** The decisions a person can make about a topic. Later builds keep them. */
export function TopicActions({
  projectId,
  topic,
  topics,
  mergeDisabled,
}: {
  projectId: string;
  topic: TopicRow;
  topics: TopicRow[];
  mergeDisabled: boolean;
}) {
  const update = useUpdateTopic(projectId);
  const accept = useAcceptTopics(projectId);
  const unaccept = useRemovePlanItem(projectId);
  const [dialog, setDialog] = useState<"rename" | "merge" | null>(null);
  if (topic.status === "merged") return null;

  const decisions = [
    topic.pinned
      ? ({ type: "unpin", label: "Unpin" } as const)
      : ({ type: "pin", label: "Pin" } as const),
    ...(topic.status === "active"
      ? [{ type: "reject", label: "Reject" } as const]
      : []),
    ...(topic.status === "rejected"
      ? [{ type: "restore", label: "Restore" } as const]
      : []),
  ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {topic.status === "active" ? (
          <Button
            size="sm"
            pending={accept.isPending}
            disabled={accept.isPending}
            onClick={() => accept.mutate([topic.id])}
          >
            Accept
          </Button>
        ) : null}
        {topic.status === "accepted" && topic.plan ? (
          <>
            <Button
              size="sm"
              variant="outline"
              pending={unaccept.isPending}
              disabled={unaccept.isPending}
              onClick={() => unaccept.mutate(topic.plan!.id)}
            >
              Un-accept
            </Button>
            <WriteButton
              projectId={projectId}
              actionId={topic.actionId}
              contentItemId={topic.plan.contentItemId}
              status={topic.plan.status}
            />
          </>
        ) : null}
        {decisions.map(({ type, label }) => (
          <Button
            key={type}
            size="sm"
            variant="outline"
            disabled={update.isPending}
            pending={update.isPending && update.variables.type === type}
            onClick={() => update.mutate({ type, topicId: topic.id })}
          >
            {label}
          </Button>
        ))}
        <Button size="sm" variant="outline" onClick={() => setDialog("rename")}>
          Rename
        </Button>
        {topic.status === "rejected" ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={mergeDisabled}
            onClick={() => setDialog("merge")}
          >
            Merge
          </Button>
        )}
      </div>
      {mergeDisabled && topic.status !== "rejected" ? (
        <p className="text-xs text-muted-foreground">
          You can merge topics when the build is finished.
        </p>
      ) : null}
      {dialog === "rename" ? (
        <RenameDialog
          projectId={projectId}
          topic={topic}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "merge" ? (
        <MergeDialog
          projectId={projectId}
          topic={topic}
          topics={topics}
          disabled={mergeDisabled}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
