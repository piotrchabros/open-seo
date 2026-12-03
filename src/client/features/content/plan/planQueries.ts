import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { contentQueryKey } from "@/client/features/content/queries";
import { growthActionsQueryKey } from "@/client/features/growth-actions/queryKey";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  acceptContentTopics,
  getContentPlan,
  getContentPlanOverview,
  removePlanItem,
  setPlanCapacity,
  updatePlanItem,
} from "@/serverFunctions/contentPlan";

export const contentPlanQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "plan"],
    queryFn: () => getContentPlan({ data: { projectId } }),
  });

export const contentPlanOverviewQueryOptions = (
  projectId: string,
  from: string,
  to: string,
) =>
  queryOptions({
    queryKey: [...contentQueryKey(projectId), "plan-overview", from, to],
    queryFn: () => getContentPlanOverview({ data: { projectId, from, to } }),
    placeholderData: keepPreviousData,
  });

/** Reloads the plan, the topics and their actions. */
function invalidatePlan(queryClient: QueryClient, projectId: string) {
  void queryClient.invalidateQueries({
    queryKey: growthActionsQueryKey(projectId),
  });
  return queryClient.invalidateQueries({
    queryKey: contentQueryKey(projectId),
  });
}

export function useAcceptTopics(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    /** At most MAX_ACCEPT_TOPICS ids. */
    mutationFn: (topicIds: string[]) =>
      acceptContentTopics({ data: { projectId, topicIds } }),
    onSuccess: ({ accepted }) => {
      toast.success(
        `Added ${accepted} topic${accepted === 1 ? "" : "s"} to the plan.`,
      );
    },
    onError: (error) => {
      toast.error(
        getErrorCode(error) === "CONFLICT"
          ? "A topic changed, or the action for its page belongs to another topic. Reload, or merge the two topics."
          : getStandardErrorMessage(error, "Could not accept the topics."),
      );
    },
    // Also after an error: some topics may have been accepted.
    onSettled: () => invalidatePlan(queryClient, projectId),
  });
}

/** Un-accepts the topic of the plan item. */
export function useRemovePlanItem(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planItemId: string) =>
      removePlanItem({ data: { projectId, planItemId } }),
    onSuccess: () => {
      toast.success("Removed from the plan. Its action was kept.");
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not remove the topic."),
      );
    },
    onSettled: () => invalidatePlan(queryClient, projectId),
  });
}

export function useUpdatePlanItem(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      planItemId: string;
      dueDate?: string;
      authorUserId?: string | null;
    }) => updatePlanItem({ data: { projectId, ...input } }),
    onError: (error, { authorUserId }) => {
      toast.error(
        authorUserId && getErrorCode(error) === "VALIDATION_ERROR"
          ? "Could not assign that person. They may no longer be a member."
          : getStandardErrorMessage(error, "Could not save the plan item."),
      );
    },
    onSettled: () => invalidatePlan(queryClient, projectId),
  });
}

export function useSetPlanCapacity(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (perMonth: number) =>
      setPlanCapacity({ data: { projectId, perMonth } }),
    onSuccess: (plan) => {
      queryClient.setQueryData(
        contentPlanQueryOptions(projectId).queryKey,
        plan,
      );
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not save the monthly capacity."),
      );
    },
    onSettled: () => invalidatePlan(queryClient, projectId),
  });
}
