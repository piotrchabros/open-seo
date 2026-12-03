import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { sortBy } from "remeda";
import { toast } from "sonner";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Progress } from "@/client/components/ui/progress";
import { aiMoney } from "@/client/features/ai-visibility/shared";
import { GetCreditsButton } from "@/client/features/billing/InsufficientCreditsError";
import { invalidateSamSessions } from "@/client/features/sam/samQueries";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { startAnalysisConversation } from "@/serverFunctions/sam";
import type { ActionsSearch } from "@/types/schemas/growthActions";
import {
  ANALYSIS_SOURCES,
  type GrowthAnalysisHistoryRow,
  type GrowthAnalysisResult,
} from "@/types/schemas/growthAnalysis";
import { AnalysisHistoryTable } from "./AnalysisHistoryTable";
import { AnalysisActionsTable, AnalysisInputsTable } from "./AnalysisTables";
import {
  ANALYSIS_PARTIAL_LABELS,
  ANALYSIS_SKIP_LABELS,
  ANALYSIS_STATUS_LABELS,
  ANALYSIS_TEXT_SOURCE_LABELS,
  EFFORT_LABELS,
  OPPORTUNITY_LABELS,
} from "./labels";
import { growthAnalysisQueryOptions, isAnalysisActive } from "./queries";

type Analysis = GrowthAnalysisResult["analysis"];

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

/** What happened to the run and what the person can do about it. */
function RunState({
  result,
  onStart,
  onResume,
}: {
  result: GrowthAnalysisResult;
  onStart: () => void;
  onResume: (analysisId: string) => void;
}) {
  const { analysis, inputs } = result;
  const { status } = analysis;

  if (status === "queued" || status === "running") {
    // A resumed run still has the old input rows, so they say nothing about progress.
    const resumed = analysis.startedAt !== analysis.createdAt;
    return (
      <div className="space-y-1">
        {status === "queued" ? (
          <p>Waiting to start</p>
        ) : resumed ? (
          <p>Running again</p>
        ) : (
          <Progress
            value={(inputs.length / ANALYSIS_SOURCES.length) * 100}
            aria-label="Sources read"
          >
            <span className="text-sm">
              {inputs.length} of {ANALYSIS_SOURCES.length} sources read
            </span>
          </Progress>
        )}
        <p className="text-sm text-muted-foreground">
          You can leave this page. It updates by itself.
        </p>
      </div>
    );
  }
  if (status === "completed") {
    return (
      <p className="text-sm text-muted-foreground">
        {ANALYSIS_STATUS_LABELS[status]}
        {analysis.completedAt
          ? ` ${formatDateTime(analysis.completedAt)}`
          : null}
      </p>
    );
  }

  const outOfCredits = analysis.error === "INSUFFICIENT_CREDITS";
  const reason =
    status === "partial"
      ? analysis.partialReason &&
        ANALYSIS_PARTIAL_LABELS[analysis.partialReason]
      : status === "skipped"
        ? analysis.skipReason && ANALYSIS_SKIP_LABELS[analysis.skipReason]
        : getStandardErrorMessage(new Error(analysis.error ?? ""));
  return (
    <Alert variant="warning">
      <AlertDescription className="space-y-2">
        <p>
          {ANALYSIS_STATUS_LABELS[status]}
          {reason ? `: ${reason}` : null}
        </p>
        <div className="flex flex-wrap gap-2">
          {status === "interrupted" ? (
            <>
              <Button size="sm" onClick={() => onResume(analysis.id)}>
                Resume
              </Button>
              <Button size="sm" variant="outline" onClick={onStart}>
                Start a new analysis
              </Button>
              {outOfCredits ? <GetCreditsButton /> : null}
            </>
          ) : (
            <Button size="sm" onClick={onStart}>
              Run again
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** The first steps to take, from the stored result. Evidence is in the table. */
function TopSteps({
  actions,
  onOpen,
}: {
  actions: GrowthAnalysisResult["actions"];
  onOpen: (actionId: string) => void;
}) {
  const steps = sortBy(
    actions.filter((action) => action.topStep !== null),
    (action) => action.topStep ?? 0,
  ).slice(0, 3);
  if (steps.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="font-medium">Top steps</h3>
      <ol className="list-decimal space-y-3 pl-5">
        {steps.map((step) => (
          <li key={step.actionId} className="space-y-1">
            <Button
              variant="link"
              className="h-auto p-0 text-left"
              onClick={() => onOpen(step.actionId)}
            >
              <span data-ph-mask>{step.title}</span>
            </Button>
            <p className="text-sm text-muted-foreground" data-ph-mask>
              {step.reason}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline">
                Opportunity: {OPPORTUNITY_LABELS[step.opportunity]}
              </Badge>
              <Badge variant="outline">
                Effort: {EFFORT_LABELS[step.effort]}
              </Badge>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SummaryBlock({ analysis }: { analysis: Analysis }) {
  const active = isAnalysisActive(analysis.status);
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="font-medium">Summary</h3>
        {analysis.summarySource ? (
          <Badge variant="outline">
            {ANALYSIS_TEXT_SOURCE_LABELS[analysis.summarySource]}
          </Badge>
        ) : null}
      </div>
      {analysis.summary ? (
        <p className="whitespace-pre-line" data-ph-mask>
          {analysis.summary}
        </p>
      ) : (
        <p className="text-muted-foreground">
          {active ? "No summary yet." : "No summary."}
        </p>
      )}
    </section>
  );
}

/** Opens a chat with the AI Agent that starts from this analysis. */
function DiscussButton({
  projectId,
  analysisId,
}: {
  projectId: string;
  analysisId: string;
}) {
  const navigate = useNavigate();
  const discuss = useMutation({
    mutationFn: () =>
      startAnalysisConversation({ data: { projectId, analysisId } }),
    onSuccess: async ({ sessionId }) => {
      // SamChat treats a session id missing from the cached list as archived.
      await invalidateSamSessions(projectId);
      await navigate({
        to: "/p/$projectId/sam",
        params: { projectId },
        search: { s: sessionId },
      });
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={discuss.isPending}
      onClick={() => discuss.mutate()}
    >
      {discuss.isPending ? "Opening…" : "Discuss in AI Agent"}
    </Button>
  );
}

function AnalysisResult({
  projectId,
  result,
  search,
  onSearchChange,
  onStart,
  onResume,
}: {
  projectId: string;
  result: GrowthAnalysisResult;
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
  onStart: () => void;
  onResume: (analysisId: string) => void;
}) {
  const { analysis, inputs, actions } = result;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <RunState result={result} onStart={onStart} onResume={onResume} />
        <p className="text-sm text-muted-foreground">
          {analysis.capUsd === 0 ? (
            "This analysis is free."
          ) : (
            <>
              Cost {aiMoney(analysis.actualCostUsd)} of up to{" "}
              {aiMoney(analysis.capUsd)}.
            </>
          )}
        </p>
        {analysis.status === "completed" || analysis.status === "partial" ? (
          <DiscussButton projectId={projectId} analysisId={analysis.id} />
        ) : null}
      </div>
      <SummaryBlock analysis={analysis} />
      <TopSteps
        actions={actions}
        onOpen={(actionId) => onSearchChange({ actionId })}
      />
      {isAnalysisActive(analysis.status) && actions.length === 0 ? (
        <p className="text-muted-foreground">
          Proposals appear here once the sources are read.
        </p>
      ) : (
        <AnalysisActionsTable
          key={analysis.id}
          projectId={projectId}
          actions={actions}
          search={search}
          onSearchChange={onSearchChange}
        />
      )}
      {inputs.length > 0 ? (
        <section className="space-y-2">
          <h3 className="font-medium">Data used and missing</h3>
          <AnalysisInputsTable inputs={inputs} />
        </section>
      ) : null}
    </div>
  );
}

export function AnalysisPanel({
  projectId,
  history,
  search,
  onSearchChange,
  onStart,
  onResume,
}: {
  projectId: string;
  history: GrowthAnalysisHistoryRow[];
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
  onStart: () => void;
  onResume: (analysisId: string) => void;
}) {
  const analysisId = search.analysisId ?? history[0]?.id;
  const resultQuery = useQuery({
    ...growthAnalysisQueryOptions(projectId, analysisId ?? ""),
    enabled: analysisId !== undefined,
  });

  if (!analysisId) {
    return (
      <EmptyState
        title="No analysis yet"
        description="An analysis reads the data stored for this project and proposes up to 10 new actions and 3 top steps. It changes nothing else."
        action={<Button onClick={onStart}>Start analysis</Button>}
      />
    );
  }

  const shown = history.find((row) => row.id === analysisId);
  return (
    <div className="space-y-8">
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium">
            {shown
              ? `Analysis of ${formatDateTime(shown.createdAt)}`
              : "Analysis"}
          </h2>
          {/* Enabled during a run: the dialog points to the running one. */}
          <Button onClick={onStart}>Start analysis</Button>
        </div>
        <QueryState
          query={resultQuery}
          errorFallback="Could not load this analysis."
        >
          {(result) =>
            result === null ? (
              <p className="text-muted-foreground">Analysis not found.</p>
            ) : (
              <AnalysisResult
                projectId={projectId}
                result={result}
                search={search}
                onSearchChange={onSearchChange}
                onStart={onStart}
                onResume={onResume}
              />
            )
          }
        </QueryState>
      </div>
      {/* Outside QueryState, so a bad analysisId still lets the user pick another. */}
      <section className="space-y-2">
        <h3 className="font-medium">Past analyses</h3>
        <AnalysisHistoryTable
          history={history}
          activeId={analysisId}
          onOpen={(id) =>
            onSearchChange({ analysisId: id, q: undefined, type: undefined })
          }
        />
      </section>
    </div>
  );
}
