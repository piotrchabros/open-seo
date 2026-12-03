import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { aiVisibilityKey } from "@/client/features/ai-visibility/shared";
import { growthActionsQueryKey } from "@/client/features/growth-actions/queryKey";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  createContentItem,
  createContentItemFromUpload,
  getContentItem,
  getContentOverview,
  getContentVersion,
  requestIndexing,
  saveContentStep,
  setContentRecommendationStatus,
} from "@/serverFunctions/content";
import {
  createArticleFromTitle,
  estimateTopicBuild,
  getContentTopic,
  getContentTopics,
  getTopicTitles,
  polishTopicTitles,
  updateContentTopic,
} from "@/serverFunctions/contentPlan";
import type { ContentItemView } from "@/types/schemas/content";
import type { ContentTopicAction } from "@/types/schemas/contentPlan";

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

export const contentItemQueryOptions = (projectId: string, itemId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "item", itemId],
    queryFn: () => getContentItem({ data: { projectId, itemId } }),
    refetchInterval: (query) =>
      query.state.data?.generationStatus === "queued" ||
      query.state.data?.generationStatus === "running"
        ? 3000
        : false,
  });

export const contentVersionQueryOptions = (
  projectId: string,
  itemId: string,
  versionId: string,
) =>
  queryOptions({
    queryKey: [
      ...contentQueryKey(projectId),
      "item",
      itemId,
      "version",
      versionId,
    ],
    queryFn: () =>
      getContentVersion({ data: { projectId, itemId, versionId } }),
    staleTime: Infinity, // versions never change
  });

type NewContentInput =
  | { origin: "prompt"; promptId: string }
  | { origin: "title"; title: string }
  | {
      origin: "optimize";
      sourceText?: string;
      sourceUrl?: string;
      revisesItemId?: string;
    }
  | { origin: "optimize"; file: File };

/** Creates a content item, then opens it in the wizard. */
export function useCreateContentItem(projectId: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async (
      input: NewContentInput,
    ): Promise<{ itemId: string; proposedPrompt?: string }> => {
      if ("file" in input) {
        const data = new FormData();
        data.append("projectId", projectId);
        data.append("file", input.file);
        return createContentItemFromUpload({ data });
      }
      return createContentItem({ data: { projectId, ...input } });
    },
    onSuccess: ({ itemId }) => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
      void navigate({
        to: "/p/$projectId/content/new",
        params: { projectId },
        search: { itemId, step: "prompt" },
      });
    },
  });
}

type SaveContentStepInput = {
  step: "knowledge" | "style" | "brief" | "prompt";
  documentIds?: string[];
  style?: ContentItemView["style"];
  briefMarkdown?: string;
};

export function useSaveContentStep(projectId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveContentStepInput) =>
      saveContentStep({ data: { projectId, itemId, ...input } }),
    onSuccess: (view, variables) => {
      queryClient.setQueryData(
        contentItemQueryOptions(projectId, itemId).queryKey,
        view,
      );
      if (variables.step === "prompt") {
        void queryClient.invalidateQueries({
          queryKey: aiVisibilityKey(projectId),
        });
        void queryClient.invalidateQueries({
          queryKey: contentQueryKey(projectId),
        });
        void queryClient.invalidateQueries({
          queryKey: growthActionsQueryKey(projectId),
        });
      }
    },
  });
}

export function useSetRecommendationStatus(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      recommendationId: string;
      status: "done" | "dismissed";
    }) => setContentRecommendationStatus({ data: { projectId, ...input } }),
    // Also after an error: the row may already be closed.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not update the recommendation."),
      );
    },
  });
}

export function useRequestIndexing(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemIds: string[]) =>
      requestIndexing({ data: { projectId, itemIds } }),
    onSuccess: ({ submitted, skipped, errors }) => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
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

export const contentTopicsQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "topics"],
    queryFn: () => getContentTopics({ data: { projectId } }),
    refetchInterval: (query) =>
      query.state.data?.build?.status === "queued" ||
      query.state.data?.build?.status === "running"
        ? 5000
        : false,
  });

export const contentTopicQueryOptions = (projectId: string, topicId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "topic", topicId],
    queryFn: () => getContentTopic({ data: { projectId, topicId } }),
  });

export const topicTitlesQueryOptions = (projectId: string, topicId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "topic", topicId, "titles"],
    queryFn: () => getTopicTitles({ data: { projectId, topicId } }),
  });

export function useCreateArticleFromTitle(projectId: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (input: { topicId: string; title: string; keyword: string }) =>
      createArticleFromTitle({ data: { projectId, ...input } }),
    onSuccess: ({ itemId }) => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      void navigate({
        to: "/p/$projectId/content/new",
        params: { projectId },
        search: { itemId, step: "brief" },
      });
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not start the article."),
      );
    },
  });
}

export function usePolishTopicTitles(projectId: string) {
  return useMutation({
    mutationFn: (input: { topicId: string; maxCostUsd: number }) =>
      polishTopicTitles({ data: { projectId, ...input } }),
  });
}

/** The price is checked again when the build starts, so never reuse one. */
export const topicBuildEstimateQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "topic-estimate"],
    queryFn: () => estimateTopicBuild({ data: { projectId } }),
    staleTime: 0,
    gcTime: 0,
  });

export function useUpdateTopic(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: ContentTopicAction) =>
      updateContentTopic({ data: { projectId, action } }),
    // Also after an error: the topic may have changed under the person.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
    },
    onError: (error) => {
      toast.error(
        getErrorCode(error) === "CONFLICT"
          ? "The topic changed or topics are being built. Reload and try again."
          : getStandardErrorMessage(error, "Could not update the topic."),
      );
    },
  });
}
