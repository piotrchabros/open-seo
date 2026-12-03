import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { ExpandableList } from "@/client/components/ExpandableList";
import { Markdown } from "@/client/components/Markdown";
import { QueryState } from "@/client/components/QueryState";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { Skeleton } from "@/client/components/ui/skeleton";
import {
  ACTION_LABELS,
  type ActionSourceState,
} from "@/types/schemas/growthActions";
import { ActionBaseline } from "./ActionBaseline";
import { EvidenceList, RankFactors } from "./ActionEvidence";
import { ActionForm } from "./ActionForm";
import { ActionHistory } from "./ActionHistory";
import {
  EFFORT_LABELS,
  formatDay,
  nextStatuses,
  OPPORTUNITY_LABELS,
  ORIGIN_LABELS,
  RETURN_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from "./labels";
import {
  growthActionQueryOptions,
  useChangeActionStatus,
  type ActionDetail,
} from "./queries";
import { AssigneeCell, DueDateCell } from "./TaskCells";

const SOURCE_STATE_LABELS: Record<ActionSourceState, string> = {
  open: "Reported",
  closed: "Closed at its source",
  resolved: "Resolved",
  withdrawn: ACTION_LABELS.noLongerReported,
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function RemovedBadge() {
  return <Badge variant="warning">{ACTION_LABELS.removed}</Badge>;
}

function StatusButtons({
  projectId,
  action,
}: {
  projectId: string;
  action: ActionDetail;
}) {
  const change = useChangeActionStatus(projectId);
  return (
    <div className="flex flex-wrap gap-2">
      {nextStatuses(action.status).map(({ value, label }) => (
        <Button
          key={value}
          size="sm"
          variant="outline"
          disabled={change.isPending}
          pending={change.isPending && change.variables.to === value}
          onClick={() => change.mutate({ actionIds: [action.id], to: value })}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

function Targets({ targets }: { targets: ActionDetail["targets"] }) {
  return (
    <ExpandableList
      className="space-y-1"
      items={targets}
      renderItem={(target) => (
        <li key={target.id} className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground capitalize">
            {target.kind}
          </span>
          <span className="min-w-0 break-all" data-ph-mask>
            {target.url ? (
              <SafeExternalLink
                url={target.url}
                label={target.label}
                className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
              />
            ) : (
              target.label
            )}
          </span>
          {target.removed ? <RemovedBadge /> : null}
        </li>
      )}
    />
  );
}

function Sources({ sources }: { sources: ActionDetail["sources"] }) {
  return (
    <ExpandableList
      className="space-y-2"
      items={sources}
      renderItem={(source) => (
        <li key={source.id}>
          <div className="flex flex-wrap items-center gap-2">
            <span data-ph-mask>{source.label}</span>
            {source.removed ? <RemovedBadge /> : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {SOURCE_STATE_LABELS[source.state]}, last seen{" "}
            {formatDay(source.lastSeenAt)}
          </p>
        </li>
      )}
    />
  );
}

function ActionBody({
  projectId,
  action,
}: {
  projectId: string;
  action: ActionDetail;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">{STATUS_LABELS[action.status]}</Badge>
        <Badge variant="outline">
          Opportunity: {OPPORTUNITY_LABELS[action.opportunity]}
        </Badge>
        <Badge variant="outline">Effort: {EFFORT_LABELS[action.effort]}</Badge>
        {action.returnReason ? (
          <Badge variant="info">{RETURN_LABELS[action.returnReason]}</Badge>
        ) : null}
        {action.labels.map((label) => (
          <Badge key={label} variant="outline">
            {label}
          </Badge>
        ))}
      </div>
      <StatusButtons projectId={projectId} action={action} />
      <div className="flex flex-wrap gap-6">
        <Section title="Assignee">
          <AssigneeCell projectId={projectId} action={action} />
        </Section>
        <Section title="Due date">
          <DueDateCell projectId={projectId} action={action} />
        </Section>
      </div>
      {action.reason ? (
        <Section title="Reason">
          <p className="whitespace-pre-line" data-ph-mask>
            {action.reason}
          </p>
        </Section>
      ) : null}
      {action.steps ? (
        <Section title="Steps">
          <div data-ph-mask>
            <Markdown>{action.steps}</Markdown>
          </div>
        </Section>
      ) : null}
      <Section title="Rank">
        <RankFactors
          factors={action.factors}
          score={action.score}
          smallSample={action.smallSample}
        />
      </Section>
      {action.targets.length > 0 ? (
        <Section title="Targets">
          <Targets targets={action.targets} />
        </Section>
      ) : null}
      {action.baseline ? (
        <Section title="Starting values">
          {/* Up to 25 targets with several rows each. */}
          <div className="max-h-96 overflow-y-auto">
            <ActionBaseline baseline={action.baseline} />
          </div>
        </Section>
      ) : null}
      {action.sources.length > 0 ? (
        <Section title="Sources">
          <Sources sources={action.sources} />
        </Section>
      ) : null}
      <Section title="Evidence">
        <EvidenceList projectId={projectId} evidence={action.evidence} />
      </Section>
      <Section title="History">
        <ActionHistory projectId={projectId} events={action.events} />
      </Section>
    </div>
  );
}

function ActionSheetContent({
  projectId,
  actionId,
}: {
  projectId: string;
  actionId: string;
}) {
  const [editing, setEditing] = useState(false);
  const actionQuery = useQuery(growthActionQueryOptions(projectId, actionId));
  const action = actionQuery.data;
  return (
    <>
      <SheetHeader className="p-6 pb-4">
        <SheetDescription>
          {action
            ? `${TYPE_LABELS[action.type]} · ${action.theme} · ${ORIGIN_LABELS[action.origin]}`
            : "Action"}
        </SheetDescription>
        <SheetTitle
          className="pr-8 text-lg font-semibold break-words"
          data-ph-mask
        >
          {action?.title ?? "Action details"}
        </SheetTitle>
        {action ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-2 self-start"
            onClick={() => setEditing(true)}
          >
            <Pencil data-icon="inline-start" />
            Edit
          </Button>
        ) : null}
      </SheetHeader>
      <div className="px-6 pb-6">
        <QueryState
          query={actionQuery}
          errorFallback="Could not load this action."
          loading={
            <div className="flex flex-col gap-4" aria-busy>
              <Skeleton className="h-8" />
              <Skeleton className="h-48" />
            </div>
          }
        >
          {(data) => <ActionBody projectId={projectId} action={data} />}
        </QueryState>
      </div>
      {editing && action ? (
        <ActionForm
          projectId={projectId}
          action={action}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

/** One action with everything known about it, over whichever tab is open. */
export function ActionSheet({
  projectId,
  actionId,
  onClose,
}: {
  projectId: string;
  actionId: string | null;
  onClose: () => void;
}) {
  // Focus starts on the panel, not on a button that changes the action.
  const panelRef = useRef<HTMLDivElement>(null);
  return (
    <Sheet
      open={actionId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        ref={panelRef}
        initialFocus={panelRef}
        className="gap-0 overflow-y-auto outline-none data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {actionId ? (
          <ActionSheetContent
            key={actionId}
            projectId={projectId}
            actionId={actionId}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
