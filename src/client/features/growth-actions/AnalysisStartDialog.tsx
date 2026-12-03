import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { aiMoney } from "@/client/features/ai-visibility/shared";
import { GetCreditsButton } from "@/client/features/billing/InsufficientCreditsError";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  resumeGrowthAnalysis,
  startGrowthAnalysis,
} from "@/serverFunctions/growthAnalysis";
import { ANALYSIS_CALL_MAX_USD } from "@/shared/growth-analysis-cost";
import { ANALYSIS_SOURCE_INFO } from "@/shared/growth-analysis-sources";
import type { GrowthAnalysisEstimate } from "@/types/schemas/growthAnalysis";
import { analysisEstimateQueryOptions } from "./queries";
import { growthActionsQueryKey } from "./queryKey";

export function AnalysisStartDialog({
  projectId,
  resumeAnalysisId,
  onClose,
  onOpenAnalysis,
}: {
  projectId: string;
  resumeAnalysisId?: string;
  onClose: () => void;
  onOpenAnalysis: (analysisId: string) => void;
}) {
  const queryClient = useQueryClient();
  const estimateQuery = useQuery(analysisEstimateQueryOptions(projectId));
  const estimate = estimateQuery.data;
  const activeAnalysisId = estimate?.activeAnalysisId ?? null;
  const start = useMutation({
    mutationFn: (maxCostUsd: number) =>
      resumeAnalysisId
        ? resumeGrowthAnalysis({
            data: { projectId, analysisId: resumeAnalysisId, maxCostUsd },
          })
        : startGrowthAnalysis({ data: { projectId, maxCostUsd } }),
    onSuccess: ({ analysisId }) => onOpenAnalysis(analysisId),
    onError: (error) => {
      const code = getErrorCode(error);
      // The price or the running analysis changed: show the new estimate.
      if (code === "VALIDATION_ERROR" || code === "CONFLICT") {
        void estimateQuery.refetch();
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: [...growthActionsQueryKey(projectId), "analysis"],
      }),
  });
  const startErrorCode = getErrorCode(start.error);

  return (
    <ConfirmDialog
      title={
        resumeAnalysisId ? "Resume growth analysis" : "Start growth analysis"
      }
      confirmLabel={
        activeAnalysisId
          ? "Show running analysis"
          : resumeAnalysisId
            ? "Resume analysis"
            : "Start analysis"
      }
      pending={start.isPending}
      onClose={onClose}
      onConfirm={() => {
        // Only a price the person can see is confirmed.
        if (estimateQuery.isFetching) return;
        if (estimateQuery.isError) void estimateQuery.refetch();
        else if (activeAnalysisId) onOpenAnalysis(activeAnalysisId);
        else if (estimate) start.mutate(estimate.costUsd);
      }}
    >
      {start.isError ? (
        <span className="mb-3 block text-destructive" role="alert">
          {startErrorCode === "VALIDATION_ERROR"
            ? "The estimate changed. Review the new cost before starting."
            : startErrorCode === "CONFLICT"
              ? "Another analysis was started, or this one can no longer be resumed."
              : getStandardErrorMessage(start.error)}{" "}
          {startErrorCode === "INSUFFICIENT_CREDITS" ? (
            <GetCreditsButton />
          ) : null}
        </span>
      ) : null}
      {estimateQuery.isFetching ? (
        "Estimating cost…"
      ) : estimateQuery.isError ? (
        `${getStandardErrorMessage(estimateQuery.error)} Choose ${resumeAnalysisId ? "Resume analysis" : "Start analysis"} to estimate again.`
      ) : estimate ? (
        <EstimateText estimate={estimate} resuming={!!resumeAnalysisId} />
      ) : null}
    </ConfirmDialog>
  );
}

// Spans, because the dialog description is a paragraph.
function EstimateText({
  estimate,
  resuming,
}: {
  estimate: GrowthAnalysisEstimate;
  resuming: boolean;
}) {
  if (estimate.activeAnalysisId) {
    return (
      <span className="block">
        An analysis is already running for this project. Only one can run at a
        time.
      </span>
    );
  }
  const { costCredits } = estimate;
  return (
    <span className="block space-y-2">
      <span className="block font-medium text-foreground">
        {estimate.costUsd === 0
          ? "This analysis is free."
          : `Costs up to ${aiMoney(estimate.costUsd)}${costCredits === null ? "" : ` (${costCredits.toLocaleString()} credits)`}.`}
      </span>
      <span className="block">
        {estimate.modelAvailable
          ? "A model rewrites the standard text, within this cost."
          : ANALYSIS_CALL_MAX_USD === null
            ? "Text written by a model is not available yet, so this analysis uses standard text from fixed rules and makes no model call."
            : "No usable AI model is set up, so this analysis uses standard text from fixed rules."}
      </span>
      <span className="block">
        {estimate.sources.length > 0
          ? `Data used: ${estimate.sources.map((source) => ANALYSIS_SOURCE_INFO[source].label).join(", ")}.`
          : "No project data yet."}
      </span>
      {estimate.missing.length > 0 ? (
        <span className="block">Not set up yet, and what each would add:</span>
      ) : null}
      {estimate.missing.map(({ source, label, adds }) => (
        <span key={source} className="block">
          {label}: {adds}
        </span>
      ))}
      <span className="block">
        It only proposes actions. It changes nothing else.
      </span>
      {resuming ? (
        <span className="block">
          Text a model already wrote is kept and not paid for again.
        </span>
      ) : null}
    </span>
  );
}
