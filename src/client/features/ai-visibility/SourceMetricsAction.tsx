import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { Button } from "@/client/components/ui/button";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  estimateAiVisibilitySourceMetrics,
  loadAiVisibilitySourceMetrics,
} from "@/serverFunctions/ai-visibility";
import type { z } from "zod";
import type { aiPageSourcesSchema } from "@/types/schemas/ai-visibility";
import { aiMoney, aiVisibilityKey } from "./shared";

type SourceMetricsFilters = Omit<
  z.input<typeof aiPageSourcesSchema>,
  "projectId" | "cursor" | "limit"
>;

export function SourceMetricsAction({
  projectId,
  input,
}: {
  projectId: string;
  input: SourceMetricsFilters;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Load Visits & DR
      </Button>
      {open && (
        <SourceMetricsDialog
          projectId={projectId}
          input={input}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function SourceMetricsDialog({
  projectId,
  input,
  onClose,
}: {
  projectId: string;
  input: SourceMetricsFilters;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const estimateQuery = useQuery({
    queryKey: [...aiVisibilityKey(projectId), "source-metrics-estimate", input],
    queryFn: () =>
      estimateAiVisibilitySourceMetrics({ data: { projectId, ...input } }),
    staleTime: 0,
  });
  const estimate = estimateQuery.data;
  const load = useMutation({
    mutationFn: (maxCostUsd: number) =>
      loadAiVisibilitySourceMetrics({
        data: { projectId, ...input, maxCostUsd },
      }),
    onSuccess: () => {
      onClose();
      toast.success("Visits and domain rank loaded");
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
    // A failed load may still have cached one metric: refresh the table and
    // the estimate either way.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: aiVisibilityKey(projectId) }),
  });
  const canLoad = Boolean(
    estimate?.available && estimate.uncachedDomainCount > 0,
  );
  return (
    <ConfirmDialog
      title="Load Visits & DR"
      confirmLabel="Load"
      pending={load.isPending}
      onClose={onClose}
      onConfirm={() => {
        // Nothing to load (or no provider): confirming just closes the dialog.
        if (estimate && canLoad) load.mutate(estimate.costUsd);
        else if (estimate || estimateQuery.isError) onClose();
      }}
    >
      {estimateQuery.isError
        ? getStandardErrorMessage(estimateQuery.error)
        : !estimate
          ? "Estimating cost…"
          : !estimate.available
            ? "DataForSEO isn't configured, so visits and domain rank can't be loaded."
            : estimate.uncachedDomainCount === 0
              ? "Visits and domain rank are already loaded for all cited domains."
              : `Loads estimated monthly organic visits and domain rank (DataForSEO, 0–100) for ${estimate.uncachedDomainCount} of ${estimate.domainCount} cited domains. Costs about ${aiMoney(estimate.costUsd)}${estimate.costCredits > 0 ? ` (${estimate.costCredits} credits)` : ""}. Values are cached for 30 days, and viewing this tab never costs credits.`}
    </ConfirmDialog>
  );
}
