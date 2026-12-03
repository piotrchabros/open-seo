import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { Button } from "@/client/components/ui/button";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import { formatRelativeTime } from "@/client/lib/relative-time";
import { isHostedClientAuthMode } from "@/lib/auth-mode";
import {
  useRecheckAction,
  useStartActionContent,
  useSubmitActionIndexing,
} from "./actionStepMutations";
import { OutreachPanel } from "./OutreachPanel";
import { FactsFindings, TechnicalFindings } from "./NextStepDetails";
import { ACTION_LABELS } from "@/types/schemas/growthActions";
import type { ActionDetail } from "./queries";

type NextStep = NonNullable<ActionDetail["nextStep"]>;

const OUTCOME_LABELS = {
  resolved: "Resolved.",
  still_detected: "Still detected.",
  failed: "Could not check.",
} as const;

function StartContent({
  projectId,
  action,
}: {
  projectId: string;
  action: ActionDetail;
}) {
  const access = useSamAccess(projectId);
  const start = useStartActionContent(projectId);
  const navigate = useNavigate();
  const label = action.contentItemId
    ? "Open article"
    : action.type === "optimize"
      ? "Optimize page"
      : "Start article";
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        disabled={!action.contentItemId && access.status !== "ready"}
        pending={start.isPending}
        onClick={() =>
          start.mutate(action.id, {
            onSuccess: ({ itemId }) =>
              void navigate({
                to: "/p/$projectId/content/new",
                params: { projectId },
                search: { itemId },
              }),
          })
        }
      >
        {label}
      </Button>
      {!action.contentItemId && access.status === "setup" ? (
        <p className="text-xs text-muted-foreground">
          Needs an OpenRouter API key to write the article.{" "}
          <Link
            to="/help/openrouter-api-key"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Set it up
          </Link>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Starting is free.
          {isHostedClientAuthMode()
            ? " Writing the article uses credits."
            : null}
        </p>
      )}
    </div>
  );
}

function RecheckStatus({ action }: { action: ActionDetail }) {
  const { status, outcome, message, checkedAt } = action.recheck;
  if (status) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Re-check running...
      </p>
    );
  }
  if (!outcome) return null;
  return (
    <p
      className={
        outcome === "failed"
          ? "text-sm text-warning-foreground dark:text-warning"
          : "text-xs text-muted-foreground"
      }
      data-ph-mask
    >
      {message ?? OUTCOME_LABELS[outcome]}
      {checkedAt ? ` Checked ${formatRelativeTime(checkedAt)}.` : ""}
    </p>
  );
}

function RecheckButton({
  projectId,
  action,
  confirm,
}: {
  projectId: string;
  action: ActionDetail;
  confirm: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const recheck = useRecheckAction(projectId);
  const running = Boolean(action.recheck.status);
  const run = () =>
    recheck.mutate(
      { actionId: action.id, confirmed: confirm || undefined },
      { onSettled: () => setAsking(false) },
    );
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={running}
        pending={recheck.isPending}
        onClick={confirm ? () => setAsking(true) : run}
      >
        Re-check
      </Button>
      {asking ? (
        <ConfirmDialog
          title="Re-check this page?"
          confirmLabel="Re-check"
          pending={recheck.isPending}
          onConfirm={run}
          onClose={() => setAsking(false)}
        >
          We fetch the page again and look for the deployed markup. If the page
          needs JavaScript, this may use rendering credits on the hosted app.
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function SubmitIndexing({
  projectId,
  actionId,
  urls,
}: {
  projectId: string;
  actionId: string;
  urls: string[];
}) {
  const [asking, setAsking] = useState(false);
  const submit = useSubmitActionIndexing(projectId);
  return (
    <>
      <Button size="sm" onClick={() => setAsking(true)}>
        Submit for indexing
      </Button>
      {asking ? (
        <ConfirmDialog
          title="Submit these pages for indexing?"
          confirmLabel="Submit"
          pending={submit.isPending}
          onConfirm={() =>
            submit.mutate(
              { actionId, urls },
              { onSettled: () => setAsking(false) },
            )
          }
          onClose={() => setAsking(false)}
        >
          These pages become visible to search engines:
          {/* Spans, because the dialog text is a paragraph. */}
          <span className="mt-2 block max-h-48 overflow-y-auto" data-ph-mask>
            {urls.map((url) => (
              <span key={url} className="block break-all">
                {url}
              </span>
            ))}
          </span>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function schemaText(action: ActionDetail, nextStep: NextStep) {
  if (nextStep.step !== "recheck") return nextStep.effect;
  if (action.labels.includes(ACTION_LABELS.awaitingRecheck))
    return "The markup is marked as deployed. Re-check the page to confirm it.";
  return action.status === "done" || action.status === "measured"
    ? "You can check the page again at any time."
    : "Generate the markup, add it to the page, then re-check.";
}

function StepBody({
  projectId,
  action,
  nextStep,
}: {
  projectId: string;
  action: ActionDetail;
  nextStep: NextStep;
}) {
  const { details } = nextStep;
  const canRecheck = nextStep.step === "recheck";
  switch (details?.kind) {
    case "technical":
      return (
        <>
          <TechnicalFindings
            projectId={projectId}
            details={details}
            // Imported steps are the instruction, and the panel shows them.
            showInstruction={action.steps !== details.howToFix}
          />
          {canRecheck ? (
            <RecheckButton
              projectId={projectId}
              action={action}
              confirm={false}
            />
          ) : null}
        </>
      );
    case "schema":
      return (
        <>
          <p className="text-muted-foreground">
            {schemaText(action, nextStep)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={
                <Link
                  to="/p/$projectId/schema"
                  params={{ projectId }}
                  search={
                    details.recommendationId
                      ? { recommendation: details.recommendationId }
                      : {
                          type: details.schemaType ?? undefined,
                          url: details.url ?? undefined,
                        }
                  }
                />
              }
            >
              {details.recommendationId ? "Open in Schema" : "Generate markup"}
            </Button>
            {canRecheck ? (
              <RecheckButton projectId={projectId} action={action} confirm />
            ) : null}
          </div>
        </>
      );
    case "indexing":
      return (
        <SubmitIndexing
          projectId={projectId}
          actionId={action.id}
          urls={details.urls}
        />
      );
    case "facts":
      return <FactsFindings details={details} />;
    case "outreach":
      return (
        <OutreachPanel
          key={action.id}
          projectId={projectId}
          action={action}
          details={details}
        />
      );
    default:
      return <p data-ph-mask>{nextStep.effect}</p>;
  }
}

/** What to do next for this action, and the button that does it. */
export function ActionNextStep({
  projectId,
  action,
}: {
  projectId: string;
  action: ActionDetail;
}) {
  const { nextStep, recheck } = action;
  if (!nextStep) {
    // A failed re-check stays visible when no new one is offered.
    if (!recheck.status && !recheck.outcome) return null;
    return (
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Re-check</h3>
        <RecheckStatus action={action} />
      </section>
    );
  }
  const active = action.status === "open" || action.status === "in_progress";
  const isContent = action.type === "content" || action.type === "optimize";
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Next step</h3>
      {isContent && active ? (
        <StartContent projectId={projectId} action={action} />
      ) : (
        <StepBody projectId={projectId} action={action} nextStep={nextStep} />
      )}
      <RecheckStatus action={action} />
    </section>
  );
}
