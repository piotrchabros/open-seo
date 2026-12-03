import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { CopyButton } from "@/client/components/CopyButton";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Button } from "@/client/components/ui/button";
import { Textarea } from "@/client/components/ui/textarea";
import { aiMoney } from "@/client/features/ai-visibility/shared";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import { MAX_DRAFT_CHARS } from "@/types/schemas/growthActions";
import { useGenerateOutreachDraft } from "./actionStepMutations";
import { formatDay } from "./labels";
import { useUpdateAction, type ActionDetail } from "./queries";

type Details = Extract<
  NonNullable<NonNullable<ActionDetail["nextStep"]>["details"]>,
  { kind: "outreach" }
>;
type Page = NonNullable<Details["page"]>;

/** What the last check found. An unread page never reads as "brand missing". */
function checkText(page: Page) {
  const date = page.checkedAt ? ` on ${formatDay(page.checkedAt)}` : "";
  if (page.checkStatus === "checked" && page.brandPresent !== null) {
    return page.brandPresent
      ? `Checked${date}: the page names your brand.`
      : `Checked${date}: your brand was not found on the page.`;
  }
  if (page.checkStatus === "unreadable") {
    return `The page could not be checked${date}. ${page.checkError ?? ""}`.trim();
  }
  return "The page has not been checked for your brand.";
}

function PageFacts({ details }: { details: Details }) {
  const { page, competitors, citingAnswers } = details;
  return (
    <div className="space-y-1.5" data-ph-mask>
      {page ? (
        <>
          <SafeExternalLink
            url={page.url}
            label={page.title || page.url}
            className="inline-flex items-center gap-1 font-medium hover:underline"
          />
          <p className="text-xs text-muted-foreground">{checkText(page)}</p>
        </>
      ) : (
        <p className="text-muted-foreground">
          No page is linked to this action.
        </p>
      )}
      {competitors.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {page?.checkStatus === "checked"
            ? "Competitors on the page: "
            : "Competitors found at an earlier check: "}
          {competitors.map((row) => row.name).join(", ")}.
        </p>
      ) : null}
      {citingAnswers.length > 0 ? (
        <div className="text-xs text-muted-foreground">
          <p>AI answers that cite it:</p>
          <ul className="list-disc pl-4">
            {citingAnswers.map((answer) => (
              <li key={answer.observationId}>
                {answer.prompt} ({AI_ENGINE_LABELS[answer.engine]},{" "}
                {formatDay(answer.answeredAt)})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** No estimate means no key, or a custom endpoint whose price cannot be capped. */
function NoModelDraft({ projectId }: { projectId: string }) {
  const access = useSamAccess(projectId);
  const template = "The template above works without one.";
  return (
    <p className="text-xs text-muted-foreground">
      {access.status === "setup" ? (
        <>
          A model key is needed for a written draft. {template}{" "}
          <Link
            to="/help/openrouter-api-key"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Set it up
          </Link>
        </>
      ) : access.status === "ready" ? (
        `A written draft is not available with a custom model endpoint (OPENROUTER_BASE_URL), because its price cannot be capped. ${template}`
      ) : (
        `A written draft is not available right now. ${template}`
      )}
    </p>
  );
}

function ModelDraft({
  projectId,
  action,
  hasUnsaved,
  onWritten,
}: {
  projectId: string;
  action: ActionDetail;
  hasUnsaved: boolean;
  onWritten: (draft: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const generate = useGenerateOutreachDraft(projectId);
  const estimate = action.outreachDraftEstimate;
  if (!estimate) return <NoModelDraft projectId={projectId} />;
  const cost = `${aiMoney(estimate.costUsd)}${estimate.costCredits === null ? "" : ` (${estimate.costCredits.toLocaleString()} credits)`}`;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
        Write a draft with a model
      </Button>
      {asking ? (
        <ConfirmDialog
          title="Write a draft with a model?"
          confirmLabel="Write draft"
          pending={generate.isPending}
          onClose={() => setAsking(false)}
          onConfirm={() =>
            generate.mutate(
              { actionId: action.id, maxCostUsd: estimate.costUsd },
              {
                onSuccess: ({ draftMarkdown }) => onWritten(draftMarkdown),
                onSettled: () => setAsking(false),
              },
            )
          }
        >
          This costs up to {cost}. The new draft replaces the current one.
          {hasUnsaved ? " Your unsaved edits will be lost." : ""}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** The outreach step: edit and copy a message. OpenSEO never sends it. */
export function OutreachPanel({
  projectId,
  action,
  details,
}: {
  projectId: string;
  action: ActionDetail;
  details: Details;
}) {
  // null until the person types, so a background refetch never overwrites edits.
  const [edited, setEdited] = useState<string | null>(null);
  const update = useUpdateAction(projectId);
  const saved = action.draftMarkdown ?? details.template;
  const text = edited ?? saved;
  const dirty = edited !== null && edited !== saved;
  const active = action.status === "open" || action.status === "in_progress";
  return (
    <div className="space-y-3">
      <PageFacts details={details} />
      <p className="text-xs text-muted-foreground">
        Look at the page before you write: check where your brand would fit.
      </p>
      <Textarea
        aria-label="Outreach message"
        rows={10}
        value={text}
        onChange={(event) => setEdited(event.target.value)}
        maxLength={MAX_DRAFT_CHARS}
        data-ph-mask
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!dirty}
          pending={update.isPending}
          onClick={() =>
            update.mutate({
              actionId: action.id,
              patch: { draftMarkdown: text },
            })
          }
        >
          Save draft
        </Button>
        <CopyButton
          value={text}
          successMessage="Message copied."
          label="Copy message"
          size="sm"
        />
        {active ? (
          <ModelDraft
            projectId={projectId}
            action={action}
            hasUnsaved={dirty}
            onWritten={setEdited}
          />
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        OpenSEO never sends this message. Copy it and send it yourself.
      </p>
    </div>
  );
}
