import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { getContentOverview, requestIndexing } from "@/serverFunctions/content";

export const contentQueryKey = (projectId: string) =>
  ["content", projectId] as const;

export const CONTENT_RANGE_OPTIONS = [
  { value: 3, label: "Last 3 months" },
  { value: 6, label: "Last 6 months" },
  { value: 12, label: "Last 12 months" },
] as const;

export type ContentRangeMonths = 3 | 6 | 12;

// UTC days: today back to the 1st of the month `months - 1` months ago.
export function contentRange(months: ContentRangeMonths) {
  const now = new Date();
  const from = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1),
  );
  return {
    from: from.toISOString().slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

export const contentOverviewQueryOptions = (
  projectId: string,
  from: string,
  to: string,
) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "overview", from, to],
    queryFn: () => getContentOverview({ data: { projectId, from, to } }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.library.some(
        (row) =>
          row.generationStatus === "queued" ||
          row.generationStatus === "running",
      )
        ? 5000
        : false,
  });

export function useRequestIndexing(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemIds: string[]) =>
      requestIndexing({ data: { projectId, itemIds } }),
    onSuccess: ({ submitted, skipped, errors }) => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      const skippedNote = skipped.length
        ? ` ${skipped.length} skipped: not published, or not on this project's domain.`
        : "";
      if (submitted === 0) {
        toast.warning(`Nothing was submitted for indexing.${skippedNote}`);
      } else {
        toast.success(
          `Submitted ${submitted} article${submitted === 1 ? "" : "s"} for indexing.${skippedNote}`,
        );
      }
      for (const message of errors) toast.error(message);
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not request indexing."),
      );
    },
  });
}
