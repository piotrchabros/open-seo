import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { QueryState } from "@/client/components/QueryState";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import type {
  Comparison,
  IncidentStatus,
  MetricSource,
} from "@/types/schemas/monitoring";
import { AREA_LABELS, formatDateTime } from "../labels";
import {
  incidentQueryOptions,
  useCreateActionFromIncident,
  useUpdateIncident,
  type IncidentDetail,
} from "../queries";
import {
  EVENT_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
  severityVariant,
} from "./incidentLabels";

const COMPARISON_LABELS: Record<Comparison, string> = {
  previous_period: "Previous period",
  baseline: "Baseline",
  previous_snapshot: "Previous check",
  absolute: "Fixed threshold",
};

const SOURCE_LABELS: Record<MetricSource, string> = {
  gsc: "Google Search Console",
  ga4: "Google Analytics",
  rank_tracker: "Rank Tracker",
  dataforseo_backlinks: "Backlinks (DataForSEO)",
  direct_fetch: "Direct page check",
  dataforseo_lighthouse: "Lighthouse (DataForSEO)",
  ai_visibility: "AI Visibility",
  ct_log: "Certificate transparency log",
  system: "OpenSEO",
};

const UNASSIGNED = "none";

const fmt = (value: number | null) =>
  value === null
    ? "—"
    : Number.isInteger(value)
      ? String(value)
      : value.toFixed(1);

export function IncidentSheet({
  projectId,
  incidentId,
  onClose,
}: {
  projectId: string | null;
  incidentId: string | null;
  onClose: () => void;
}) {
  const open = projectId !== null && incidentId !== null;
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {open ? (
          <IncidentSheetBody projectId={projectId} incidentId={incidentId} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function IncidentSheetBody({
  projectId,
  incidentId,
}: {
  projectId: string;
  incidentId: string;
}) {
  const query = useQuery(incidentQueryOptions(projectId, incidentId));
  return (
    <QueryState query={query} errorFallback="This incident could not load.">
      {(detail) => <IncidentDetailView projectId={projectId} detail={detail} />}
    </QueryState>
  );
}

function IncidentDetailView({
  projectId,
  detail,
}: {
  projectId: string;
  detail: IncidentDetail;
}) {
  const { incident, evidence, events, members } = detail;
  const update = useUpdateIncident(projectId);
  const createAction = useCreateActionFromIncident(projectId);
  const resolved = incident.status === "resolved";
  const memberName = (id: string | null) =>
    members.find((m) => m.userId === id)?.name || id || "Unassigned";

  const change = async (input: Parameters<typeof update.mutateAsync>[0]) => {
    try {
      await update.mutateAsync(input);
    } catch (e) {
      toast.error(getStandardErrorMessage(e));
    }
  };
  const setStatus = (status: IncidentStatus) =>
    change({ incidentId: incident.id, status });

  const assigneeItems = [
    { value: UNASSIGNED, label: "Unassigned" },
    ...members.map((m) => ({ value: m.userId, label: m.name || m.email })),
  ];

  return (
    <div className="space-y-5 p-6">
      <SheetHeader className="p-0">
        <SheetDescription className="flex items-center gap-2">
          <Badge variant={severityVariant(incident.severity)}>
            {SEVERITY_LABELS[incident.severity]}
          </Badge>
          {AREA_LABELS[incident.area]} · {STATUS_LABELS[incident.status]}
        </SheetDescription>
        <SheetTitle>{incident.title}</SheetTitle>
      </SheetHeader>

      <p className="text-sm">{incident.description}</p>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">First seen</dt>
        <dd>{formatDateTime(incident.detectedAt)}</dd>
        <dt className="text-muted-foreground">Last seen</dt>
        <dd>{formatDateTime(incident.lastSeenAt)}</dd>
        <dt className="text-muted-foreground">Current value</dt>
        <dd>{fmt(incident.currentValue)}</dd>
        <dt className="text-muted-foreground">Compared with</dt>
        <dd>
          {fmt(incident.baselineValue)}
          {incident.delta !== null
            ? ` (${incident.delta > 0 ? "+" : ""}${fmt(incident.delta)})`
            : ""}
        </dd>
        <dt className="text-muted-foreground">Basis</dt>
        <dd>
          {COMPARISON_LABELS[incident.comparison]}
          {incident.comparisonStart && incident.comparisonEnd
            ? `, ${incident.comparisonStart} to ${incident.comparisonEnd}`
            : ""}
        </dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd>{SOURCE_LABELS[incident.source]}</dd>
        {resolved ? (
          <>
            <dt className="text-muted-foreground">Resolved</dt>
            <dd>{formatDateTime(incident.resolvedAt)}</dd>
          </>
        ) : null}
      </dl>

      {evidence.length ? (
        <section className="space-y-1">
          <h3 className="text-sm font-medium">Evidence</h3>
          <ul className="space-y-1 text-sm">
            {evidence.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-1">
                <span className="text-muted-foreground">{e.label}:</span>
                {e.href ? (
                  <SafeExternalLink
                    url={e.href}
                    label={e.valueText}
                    className="inline-flex items-center gap-1 break-all underline underline-offset-4"
                  />
                ) : (
                  <span className="break-all">{e.valueText}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-1">
        <h3 className="text-sm font-medium">Suggested fix</h3>
        <p className="text-sm">{incident.suggestedFix}</p>
      </section>

      <section className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-sm text-muted-foreground">Assignee</span>
          <Select
            items={assigneeItems}
            value={incident.assigneeUserId ?? UNASSIGNED}
            disabled={resolved || update.isPending}
            onValueChange={(v) =>
              change({
                incidentId: incident.id,
                assigneeUserId: !v || v === UNASSIGNED ? null : v,
              })
            }
          >
            <SelectTrigger size="sm" aria-label="Assignee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {assigneeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!resolved ? (
          <div className="flex flex-wrap gap-2">
            {incident.status === "detected" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending}
                onClick={() => setStatus("acknowledged")}
              >
                Acknowledge
              </Button>
            ) : null}
            {incident.status !== "in_progress" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending}
                onClick={() => setStatus("in_progress")}
              >
                Start work
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={update.isPending}
              onClick={() => setStatus("resolved")}
            >
              Close
            </Button>
          </div>
        ) : null}
        {!resolved ? (
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-20 text-muted-foreground">Mute until</span>
            <Input
              type="date"
              className="h-8 w-40"
              value={incident.mutedUntil?.slice(0, 10) ?? ""}
              onChange={(e) =>
                change({
                  incidentId: incident.id,
                  mutedUntil: e.target.value
                    ? new Date(`${e.target.value}T23:59:59`).toISOString()
                    : null,
                })
              }
            />
          </label>
        ) : null}
        {incident.actionId ? (
          <Link
            to="/p/$projectId/actions"
            params={{ projectId }}
            search={{ tab: "tasks", actionId: incident.actionId }}
            className="text-sm underline underline-offset-4"
          >
            Open the linked Action
          </Link>
        ) : (
          <Button
            size="sm"
            disabled={createAction.isPending}
            onClick={async () => {
              try {
                await createAction.mutateAsync(incident.id);
                toast.success("Action created.");
              } catch (e) {
                toast.error(getStandardErrorMessage(e));
              }
            }}
          >
            Create action
          </Button>
        )}
      </section>

      <section className="space-y-1 border-t pt-4">
        <h3 className="text-sm font-medium">History</h3>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {events.map((e) => (
            <li key={e.id}>
              {formatDateTime(e.createdAt)} · {EVENT_LABELS[e.kind]}
              {e.kind === "assigned"
                ? ` to ${memberName(e.toValue)}`
                : e.toValue && e.kind !== "action_created"
                  ? `: ${e.toValue}`
                  : ""}
              {e.actorUserId ? ` by ${memberName(e.actorUserId)}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
