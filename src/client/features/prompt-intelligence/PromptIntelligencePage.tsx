import { useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { SkeletonPageContent } from "@/client/components/SkeletonPresets";
import { Button } from "@/client/components/ui/button";
import { EngineFilter } from "@/client/features/ai-visibility/EngineFilter";
import {
  PromptDateRange,
  PromptRange,
  promptPeriod,
} from "@/client/features/ai-visibility/PromptDateRange";
import {
  AiQueryError,
  aiTrackerQueryOptions,
  aiVisibilityKey,
} from "@/client/features/ai-visibility/shared";
import type { AiEngine, AiTrackerState } from "@/shared/ai-visibility";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  getPromptIntelligence,
  ratePromptsNow,
} from "@/serverFunctions/promptIntelligence";
import { FunnelMatrix } from "./FunnelMatrix";
import {
  PromptIntelligenceTable,
  type PromptIntelligenceFilters,
} from "./PromptIntelligenceTable";
import { PromptIntelligenceSummary } from "./PromptIntelligenceSummary";

const POLL_INTERVAL_MS = 5_000;
// Ratings that are still pending after this long stop being re-read.
const POLL_WINDOW_MS = 2 * 60_000;

export function PromptIntelligencePage({
  projectId,
  promptIds,
  onClearPromptIds,
}: {
  projectId: string;
  promptIds?: string[];
  onClearPromptIds: () => void;
}) {
  const trackerQuery = useQuery(aiTrackerQueryOptions(projectId));
  return (
    <div className="space-y-5">
      <PageHeader
        title="Prompt Intelligence"
        description="Rate each tracked prompt by business priority, health and fit, and see where your funnel is thin."
      />
      {trackerQuery.isPending ? (
        <SkeletonPageContent />
      ) : trackerQuery.isError ? (
        <AiQueryError
          error={trackerQuery.error}
          retry={() => {
            void trackerQuery.refetch();
          }}
        />
      ) : !trackerQuery.data.tracker ? (
        <EmptyState
          variant="card"
          title="Set up Prompt Tracking first"
          description="Prompt Intelligence rates the prompts you track. Add prompts to start."
          action={
            <Button
              render={
                <Link to="/p/$projectId/ai-visibility" params={{ projectId }} />
              }
            >
              Go to Prompt Tracking
            </Button>
          }
        />
      ) : (
        <PromptIntelligenceContent
          projectId={projectId}
          state={trackerQuery.data}
          promptIds={promptIds}
          onClearPromptIds={onClearPromptIds}
        />
      )}
    </div>
  );
}

function PromptIntelligenceContent({
  projectId,
  state,
  promptIds,
  onClearPromptIds,
}: {
  projectId: string;
  state: AiTrackerState;
  promptIds?: string[];
  onClearPromptIds: () => void;
}) {
  const [period, setPeriod] = useState(() => promptPeriod());
  const [selectedEngines, setSelectedEngines] = useState<AiEngine[] | null>(
    null,
  );
  const [filters, setFilters] = useState<PromptIntelligenceFilters>({
    archived: false,
  });
  const [mountedAt, setMountedAt] = useState(() => Date.now());
  const engines = selectedEngines ?? state.engines;
  // Metrics need a window, so "All" runs from the tracker's creation to today.
  const all = period.preset === PromptRange.All;
  const from = all
    ? (state.tracker?.createdAt.slice(0, 10) ?? "1970-01-01")
    : period.start;
  const to = all ? new Date().toISOString().slice(0, 10) : period.end;
  const input = { from, to, engines, ...filters };

  const query = useQuery({
    queryKey: [...aiVisibilityKey(projectId), "promptIntelligence", input],
    queryFn: () => getPromptIntelligence({ data: { projectId, ...input } }),
    placeholderData: keepPreviousData,
    refetchInterval: (current) => {
      const data = current.state.data;
      const awaiting = data?.ratingsAvailable && data.summary.awaiting > 0;
      return awaiting && Date.now() - mountedAt < POLL_WINDOW_MS
        ? POLL_INTERVAL_MS
        : false;
    },
  });
  const data = query.data;
  const queryClient = useQueryClient();
  const rateNow = useMutation({
    mutationFn: () => ratePromptsNow({ data: { projectId } }),
    onSuccess: ({ started, retryAfter }) => {
      if (!started && retryAfter)
        toast(
          `Rating is already running. If prompts stay unrated, try again after ${new Date(retryAfter).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
        );
      else if (!started) toast("Nothing to rate");
      // Poll again for the new ratings.
      setMountedAt(Date.now());
      return queryClient.invalidateQueries({
        queryKey: aiVisibilityKey(projectId),
      });
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });

  return (
    <>
      <DataTableToolbar>
        <PromptDateRange value={period} onChange={setPeriod} />
        {state.engines.length > 1 && (
          <EngineFilter
            label="Filter by engine"
            engines={state.engines}
            value={engines}
            onChange={setSelectedEngines}
          />
        )}
        {data?.ratingsAvailable && data.summary.awaiting > 0 && (
          <Button
            variant="outline"
            disabled={rateNow.isPending}
            onClick={() => rateNow.mutate()}
          >
            Rate now
          </Button>
        )}
      </DataTableToolbar>
      {query.error && !data ? (
        <AiQueryError
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
      ) : (
        <>
          {data && (
            <>
              <PromptIntelligenceSummary
                summary={data.summary}
                ratingsAvailable={data.ratingsAvailable}
              />
              <FunnelMatrix
                funnel={data.funnel}
                leastCoveredStage={data.leastCoveredStage}
              />
            </>
          )}
          <PromptIntelligenceTable
            projectId={projectId}
            promptIds={promptIds}
            onClearPromptIds={onClearPromptIds}
            data={data}
            isLoading={query.isPending}
            isRefreshing={query.isPlaceholderData}
            filters={filters}
            onFiltersChange={setFilters}
            from={from}
            to={to}
          />
        </>
      )}
    </>
  );
}
