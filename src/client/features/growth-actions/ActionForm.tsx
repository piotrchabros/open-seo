import { revalidateLogic } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormDialog } from "@/client/components/FormDialog";
import { useAppForm } from "@/client/components/form/useAppForm";
import { Button } from "@/client/components/ui/button";
import { aiTrackerQueryOptions } from "@/client/features/ai-visibility/shared";
import { safeHttpUrl } from "@/shared/safe-url";
import {
  EFFORT_LEVELS,
  GROWTH_ACTION_TYPES,
  OPPORTUNITY_LEVELS,
  type GrowthActionCreate,
  type GrowthActionPatch,
} from "@/types/schemas/growthActions";
import {
  assignableMembersQueryOptions,
  useCreateAction,
  useUpdateAction,
  type ActionDetail,
} from "./queries";
import {
  EFFORT_LABELS,
  OPPORTUNITY_LABELS,
  TYPE_LABELS,
  memberName,
} from "./labels";

const MAX_TARGETS = 25;
// Select values cannot be empty, so "nothing chosen" has its own value.
const NONE = "none";

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const toItems = <T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
) => values.map((value) => ({ value, label: labels[value] }));

const typeItems = toItems(GROWTH_ACTION_TYPES, TYPE_LABELS);
const opportunityItems = toItems(OPPORTUNITY_LEVELS, OPPORTUNITY_LABELS);
const effortItems = toItems(EFFORT_LEVELS, EFFORT_LABELS);

const formSchema = z
  .object({
    type: z.enum(GROWTH_ACTION_TYPES),
    title: z.string().trim().min(1, "Enter a title.").max(200),
    theme: z.string().trim().max(80),
    reason: z.string().trim().max(2000),
    steps: z.string().trim().max(5000),
    opportunity: z.enum(OPPORTUNITY_LEVELS),
    effort: z.enum(EFFORT_LEVELS),
    assigneeUserId: z.string(),
    dueDate: z.string(),
    promptId: z.string(),
    pages: z.string(),
    keywords: z.string(),
  })
  .superRefine((value, ctx) => {
    const pages = lines(value.pages);
    if (pages.some((url) => !safeHttpUrl(url))) {
      ctx.addIssue({
        code: "custom",
        path: ["pages"],
        message: "Enter full http or https URLs, one per line.",
      });
    }
    const total =
      pages.length +
      lines(value.keywords).length +
      (value.promptId === NONE ? 0 : 1);
    if (total > MAX_TARGETS) {
      ctx.addIssue({
        code: "custom",
        path: ["pages"],
        message: `An action can have at most ${MAX_TARGETS} pages, keywords and prompts together.`,
      });
    }
  });

type FormValues = z.infer<typeof formSchema>;

function toDefaults(action: ActionDetail | undefined): FormValues {
  return {
    type: action?.type ?? "content",
    title: action?.title ?? "",
    theme: action?.theme ?? "",
    reason: action?.reason ?? "",
    steps: action?.steps ?? "",
    opportunity: action?.opportunity ?? "medium",
    effort: action?.effort ?? "medium",
    assigneeUserId: action?.assigneeUserId ?? NONE,
    dueDate: action?.dueDate ?? "",
    promptId: NONE,
    pages: "",
    keywords: "",
  };
}

function toTargets(
  value: FormValues,
): NonNullable<GrowthActionCreate["targets"]> {
  return [
    ...(value.promptId === NONE
      ? []
      : [{ kind: "prompt" as const, promptId: value.promptId }]),
    ...lines(value.pages).map((url) => ({ kind: "page" as const, url })),
    ...lines(value.keywords).map((keyword) => ({
      kind: "keyword" as const,
      keyword,
    })),
  ];
}

function toCreate(value: FormValues): GrowthActionCreate {
  return {
    type: value.type,
    title: value.title,
    theme: value.theme || undefined,
    reason: value.reason || undefined,
    steps: value.steps || undefined,
    opportunity: value.opportunity,
    effort: value.effort,
    assigneeUserId:
      value.assigneeUserId === NONE ? undefined : value.assigneeUserId,
    dueDate: value.dueDate || undefined,
    targets: toTargets(value),
  };
}

// Only changed fields go out: a text key freezes the text against the next
// import, and a rating key freezes the ratings.
function toPatch(value: FormValues, initial: FormValues): GrowthActionPatch {
  const patch: GrowthActionPatch = {};
  if (value.title !== initial.title) patch.title = value.title;
  if (value.theme !== initial.theme) patch.theme = value.theme;
  if (value.reason !== initial.reason) patch.reason = value.reason;
  if (value.steps !== initial.steps) patch.steps = value.steps;
  if (value.opportunity !== initial.opportunity) {
    patch.opportunity = value.opportunity;
  }
  if (value.effort !== initial.effort) patch.effort = value.effort;
  if (value.assigneeUserId !== initial.assigneeUserId) {
    patch.assigneeUserId =
      value.assigneeUserId === NONE ? null : value.assigneeUserId;
  }
  if (value.dueDate !== initial.dueDate) patch.dueDate = value.dueDate || null;
  const targets = toTargets(value);
  if (targets.length > 0) patch.targets = targets;
  return patch;
}

/** Create dialog when `action` is missing, edit dialog otherwise. */
export function ActionForm({
  projectId,
  action,
  onClose,
  onSaved,
}: {
  projectId: string;
  action?: ActionDetail;
  onClose: () => void;
  onSaved: (actionId: string) => void;
}) {
  const create = useCreateAction(projectId);
  const update = useUpdateAction(projectId);
  const members = useQuery(assignableMembersQueryOptions(projectId));
  // Targets can be added to an action that has none, never changed later.
  const [canSetTargets] = useState(!action || action.targets.length === 0);
  const tracker = useQuery({
    ...aiTrackerQueryOptions(projectId),
    enabled: canSetTargets,
  });
  // Frozen at mount: a refetch must not turn a colleague's change into ours.
  const [initial] = useState(() => toDefaults(action));
  const isEdit = Boolean(action);

  const form = useAppForm({
    defaultValues: initial,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: formSchema.refine((value) => !isEdit || value.theme !== "", {
        path: ["theme"],
        message: "Enter a theme.",
      }),
    },
    onSubmit: async ({ value }) => {
      if (action) {
        const patch = toPatch(value, initial);
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        await update.mutateAsync({ actionId: action.id, patch });
        toast.success("Action saved.");
        onSaved(action.id);
        return;
      }
      const result = await create.mutateAsync(toCreate(value));
      toast.success(
        result.alreadyExists
          ? "This action already exists. Opening it."
          : "Action created.",
      );
      onSaved(result.actionId);
    },
  });

  const memberItems = [
    { value: NONE, label: "Unassigned" },
    ...(members.data ?? []).map((member) => ({
      value: member.userId,
      label: member.name || member.email,
    })),
  ];
  // A person who left still shows, so the select never renders a bare id.
  if (
    action?.assigneeUserId &&
    !memberItems.some((item) => item.value === action.assigneeUserId)
  ) {
    memberItems.push({
      value: action.assigneeUserId,
      label: memberName(members.data, action.assigneeUserId),
    });
  }
  const promptItems = [
    { value: NONE, label: "No prompt" },
    ...(tracker.data?.prompts ?? [])
      .filter((prompt) => !prompt.archived)
      .map((prompt) => ({
        value: prompt.id,
        label: prompt.text.slice(0, 100),
      })),
  ];
  const pending = create.isPending || update.isPending;

  return (
    <FormDialog
      wide
      title={isEdit ? "Edit action" : "Create action"}
      onClose={onClose}
      actions={
        <>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="action-form" pending={pending}>
            {isEdit ? "Save changes" : "Create action"}
          </Button>
        </>
      }
    >
      <form.AppForm>
        <form.Form id="action-form" className="space-y-3">
          {isEdit ? null : (
            <form.AppField name="type">
              {(field) => <field.SelectField label="Type" items={typeItems} />}
            </form.AppField>
          )}
          <form.AppField name="title">
            {(field) => <field.TextField label="Title" data-ph-mask />}
          </form.AppField>
          <form.AppField name="theme">
            {(field) => (
              <field.TextField
                label="Theme"
                description={
                  isEdit
                    ? "Groups related actions, for example a topic or a product line."
                    : "Optional. Groups related actions; a default is used if left empty."
                }
              />
            )}
          </form.AppField>
          <form.AppField name="reason">
            {(field) => <field.TextareaField label="Reason" rows={3} />}
          </form.AppField>
          <form.AppField name="steps">
            {(field) => (
              <field.TextareaField
                label="Steps"
                description="Markdown is supported."
                rows={4}
              />
            )}
          </form.AppField>
          <div className="grid gap-3 sm:grid-cols-2">
            <form.AppField name="opportunity">
              {(field) => (
                <field.SelectField
                  label="Opportunity"
                  items={opportunityItems}
                />
              )}
            </form.AppField>
            <form.AppField name="effort">
              {(field) => (
                <field.SelectField label="Effort" items={effortItems} />
              )}
            </form.AppField>
            <form.AppField name="assigneeUserId">
              {(field) => (
                <field.SelectField
                  label="Assignee"
                  items={memberItems}
                  disabled={members.isError}
                  description={
                    members.isError ? "Could not load the people." : undefined
                  }
                />
              )}
            </form.AppField>
            <form.AppField name="dueDate">
              {(field) => <field.TextField label="Due date" type="date" />}
            </form.AppField>
          </div>
          {canSetTargets ? (
            <>
              <form.AppField name="promptId">
                {(field) => (
                  <field.SelectField
                    label="Tracked prompt"
                    items={promptItems}
                    disabled={tracker.isError}
                  />
                )}
              </form.AppField>
              <form.AppField name="pages">
                {(field) => (
                  <field.TextareaField
                    label="Pages"
                    description="Full URLs, one per line."
                    rows={3}
                    data-ph-mask
                  />
                )}
              </form.AppField>
              <form.AppField name="keywords">
                {(field) => (
                  <field.TextareaField
                    label="Keywords"
                    description="One per line."
                    rows={3}
                    data-ph-mask
                  />
                )}
              </form.AppField>
            </>
          ) : null}
        </form.Form>
      </form.AppForm>
    </FormDialog>
  );
}
