import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { aiMoney } from "@/client/features/ai-visibility/shared";
import { GetCreditsButton } from "@/client/features/billing/InsufficientCreditsError";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { startTopicBuild } from "@/serverFunctions/contentPlan";
import type { TopicBuildEstimate } from "@/types/schemas/contentPlan";
import {
  contentTopicsQueryOptions,
  topicBuildEstimateQueryOptions,
} from "../queries";

const MISSING_NOTES: Record<TopicBuildEstimate["missing"][number], string> = {
  search_console:
    "Search Console can't be read, so this project's own data will be missing.",
  keyword_data:
    "No keyword data provider is set up, so no volumes or difficulty are bought.",
  competitors:
    "No competitor keywords are bought: no competitors are known, theirs are still current, or this market has no data.",
  model: "No language model is set up, so topics use simple grouping.",
};

export function TopicBuildDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const estimateQuery = useQuery(topicBuildEstimateQueryOptions(projectId));
  const estimate = estimateQuery.data;
  const start = useMutation({
    mutationFn: (maxCostUsd: number) =>
      startTopicBuild({ data: { projectId, maxCostUsd } }),
    onSuccess: onClose,
    onError: (error) => {
      const code = getErrorCode(error);
      if (code === "VALIDATION_ERROR") void estimateQuery.refetch();
      if (code === "CONFLICT") {
        onClose();
        toast.error("Topics are already being built.");
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: contentTopicsQueryOptions(projectId).queryKey,
      }),
  });
  const startErrorCode = getErrorCode(start.error);

  return (
    <ConfirmDialog
      title="Build content topics"
      confirmLabel="Build topics"
      pending={start.isPending}
      onClose={onClose}
      onConfirm={() => {
        // Only a price the person can see is confirmed.
        if (estimateQuery.isFetching) return;
        if (estimateQuery.isError) void estimateQuery.refetch();
        else if (estimate) start.mutate(estimate.costUsd);
      }}
    >
      {start.isError ? (
        <span className="mb-3 block text-destructive" role="alert">
          {startErrorCode === "VALIDATION_ERROR"
            ? "The estimate changed. Review the new cost before starting."
            : getStandardErrorMessage(start.error)}{" "}
          {startErrorCode === "INSUFFICIENT_CREDITS" ? (
            <GetCreditsButton />
          ) : null}
        </span>
      ) : null}
      {estimateQuery.isFetching ? (
        "Estimating cost…"
      ) : estimateQuery.isError ? (
        `${getStandardErrorMessage(estimateQuery.error)} Choose Build topics to estimate again.`
      ) : estimate ? (
        <EstimateText estimate={estimate} />
      ) : null}
    </ConfirmDialog>
  );
}

// Spans, because the dialog description is a paragraph.
function EstimateText({ estimate }: { estimate: TopicBuildEstimate }) {
  const { costCredits, competitors } = estimate;
  return (
    <span className="block space-y-2">
      <span className="block font-medium text-foreground">
        {estimate.costUsd === 0
          ? "This build is free."
          : `Costs up to ${aiMoney(estimate.costUsd)}${costCredits === null ? "" : ` (${costCredits.toLocaleString()} credits)`}: keyword data ${aiMoney(estimate.dataCostUsd)}, language model ${aiMoney(estimate.modelCostUsd)}.`}
      </span>
      <span className="block">
        {`${estimate.freshKeywords.toLocaleString()} keywords have current data and are not bought again. ${estimate.staleKeywords.toLocaleString()} have missing or old data.`}
      </span>
      {competitors.length > 0 ? (
        <span className="block" data-ph-mask>
          Competitor keywords: {competitors.join(", ")}.
        </span>
      ) : null}
      <span className="block">
        {estimate.groupingMode === "model"
          ? "A language model groups the keywords."
          : "Simple grouping: fixed rules group the keywords."}
      </span>
      {estimate.missing.map((missing) => (
        <span key={missing} className="block">
          {MISSING_NOTES[missing]}
        </span>
      ))}
    </span>
  );
}
