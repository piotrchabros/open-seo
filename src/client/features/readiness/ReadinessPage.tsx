import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { EmptyState } from "@/client/components/EmptyState";
import { FormDialog } from "@/client/components/FormDialog";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import { Textarea } from "@/client/components/ui/textarea";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { startReadinessAudit } from "@/serverFunctions/readiness";
import {
  READINESS_CHECK_LABELS,
  type ReadinessOverview,
} from "@/types/schemas/readiness";
import { ReadinessHistory } from "./ReadinessHistory";
import { ReadinessResultsTable } from "./ReadinessResultsTable";
import { readinessOverviewQueryOptions, readinessQueryKey } from "./queries";

const MAX_URLS = 25;

function parseUrls(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ReadinessPage({
  projectId,
  auditId,
  initialUrl,
  onAuditChange,
  onDialogClose,
}: {
  projectId: string;
  auditId?: string;
  initialUrl?: string;
  onAuditChange: (id: string) => void;
  onDialogClose?: () => void;
}) {
  const [adding, setAdding] = useState(initialUrl !== undefined);
  const overviewQuery = useQuery(readinessOverviewQueryOptions(projectId));

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Readiness"
        description="Check whether your pages are easy for AI assistants to find, read and cite."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Add audit
          </Button>
        }
      />
      <QueryState
        query={overviewQuery}
        errorFallback="Could not load AI readiness."
      >
        {(overview) => {
          const selectedId = auditId ?? overview.lastAudit?.id;
          return (
            <>
              <UsageBanner usage={overview.usage} />
              {selectedId === undefined ? (
                <EmptyState
                  title="No readiness audits yet"
                  description="Add a few page URLs to see which AI readiness checks they pass and what to fix."
                  action={
                    <Button onClick={() => setAdding(true)}>Add audit</Button>
                  }
                />
              ) : (
                <>
                  <SummaryCards overview={overview} />
                  <ReadinessResultsTable
                    projectId={projectId}
                    auditId={selectedId}
                  />
                  <ReadinessHistory
                    projectId={projectId}
                    selectedAuditId={selectedId}
                    onSelect={onAuditChange}
                  />
                </>
              )}
            </>
          );
        }}
      </QueryState>
      {adding && (
        <AddAuditDialog
          projectId={projectId}
          usage={overviewQuery.data?.usage}
          initialUrl={initialUrl}
          onClose={() => {
            setAdding(false);
            onDialogClose?.();
          }}
          onStarted={onAuditChange}
        />
      )}
    </div>
  );
}

function UsageBanner({ usage }: { usage: ReadinessOverview["usage"] }) {
  if (usage.limit === null) return null;
  return (
    <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      {usage.used} / {usage.limit} URLs this month · resets{" "}
      {formatDate(usage.resetsAt)}
    </p>
  );
}

function SummaryCards({ overview }: { overview: ReadinessOverview }) {
  const { lastAudit, mostMissingCheck, avgReadingAge, recommendedReadingAge } =
    overview;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <SummaryCard
        label="Last audit"
        value={lastAudit ? formatDate(lastAudit.createdAt) : "—"}
        note={lastAudit?.status}
      />
      <SummaryCard
        label="Passed checks"
        value={`${overview.passed} / ${overview.applicable}`}
        note={
          overview.passRate === null
            ? undefined
            : `${Math.round(overview.passRate * 100)}%`
        }
      />
      <SummaryCard
        label="Most common gap"
        value={
          mostMissingCheck ? READINESS_CHECK_LABELS[mostMissingCheck] : "—"
        }
      />
      <SummaryCard
        label="Average reading age"
        value={avgReadingAge === null ? "—" : avgReadingAge.toFixed(1)}
        note={`Recommended ${recommendedReadingAge.min}–${recommendedReadingAge.max}`}
      />
    </div>
  );
}

function SummaryCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold">{value}</p>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

function AddAuditDialog({
  projectId,
  usage,
  initialUrl,
  onClose,
  onStarted,
}: {
  projectId: string;
  usage?: ReadinessOverview["usage"];
  initialUrl?: string;
  onClose: () => void;
  onStarted: (auditId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(initialUrl ?? "");
  const urls = parseUrls(text);
  const mutation = useMutation({
    mutationFn: () => startReadinessAudit({ data: { projectId, urls } }),
    onError: () =>
      queryClient.invalidateQueries({ queryKey: readinessQueryKey(projectId) }),
    onSuccess: async ({ auditId }) => {
      await queryClient.invalidateQueries({
        queryKey: readinessQueryKey(projectId),
      });
      onClose();
      onStarted(auditId);
    },
  });

  const errorCode = getErrorCode(mutation.error);

  return (
    <FormDialog
      title="Add audit"
      onClose={onClose}
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              urls.length === 0 || urls.length > MAX_URLS || mutation.isPending
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? "Starting…" : "Start audit"}
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder={"https://example.com/\nhttps://example.com/pricing"}
          aria-label="Page URLs, one per line"
        />
        <p
          className={
            urls.length > MAX_URLS
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {urls.length} / {MAX_URLS} URLs, one per line
        </p>
        {usage && usage.limit !== null && (
          <p className="text-xs text-muted-foreground">
            {usage.used} / {usage.limit} URLs this month · resets{" "}
            {formatDate(usage.resetsAt)}
          </p>
        )}
        {mutation.isError &&
          (errorCode === "ALLOWANCE_EXHAUSTED" ? (
            <Alert variant="warning">
              <AlertDescription>
                {getStandardErrorMessage(mutation.error)}
              </AlertDescription>
            </Alert>
          ) : (
            <p className="text-sm text-destructive">
              {getStandardErrorMessage(
                mutation.error,
                "Could not start the audit.",
              )}
            </p>
          ))}
      </div>
    </FormDialog>
  );
}
