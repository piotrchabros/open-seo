import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { chunk } from "remeda";
import { toast } from "sonner";
import { contentQueryKey } from "@/client/features/content/queries";
import { schemaQueryKey } from "@/client/features/schema-markup/queries";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  changeGrowthActionStatus,
  createGrowthAction,
  getGrowthAction,
  getGrowthActions,
  getGrowthImpact,
  getGrowthIssuePages,
  getGrowthIssues,
  listAssignableMembers,
  updateGrowthAction,
} from "@/serverFunctions/growthActions";
import {
  estimateGrowthAnalysis,
  getGrowthAnalysis,
  listGrowthAnalyses,
} from "@/serverFunctions/growthAnalysis";
import type {
  AnalysisStatus,
  GrowthAnalysisHistoryRow,
} from "@/types/schemas/growthAnalysis";
import {
  MAX_STATUS_IDS,
  type GrowthActionCreate,
  type GrowthActionPatch,
  type GrowthActionStatus,
  type UserActionStatus,
} from "@/types/schemas/growthActions";
import { STATUS_LABELS } from "./labels";
import { growthActionsQueryKey } from "./queryKey";

export type ActionList = Awaited<ReturnType<typeof getGrowthActions>>;
export type ActionRow = ActionList["actions"][number];
export type ActionDetail = Awaited<ReturnType<typeof getGrowthAction>>;
export type IssueList = Awaited<ReturnType<typeof getGrowthIssues>>;
export type ImpactRow = Awaited<
  ReturnType<typeof getGrowthImpact>
>["rows"][number];

// Findings also change outside this page, so these go stale quickly.
const STALE_TIME_MS = 10_000;

export const growthActionsQueryOptions = (
  projectId: string,
  view: "review" | "tasks",
  status?: GrowthActionStatus,
) =>
  queryOptions({
    queryKey: [
      ...growthActionsQueryKey(projectId),
      "list",
      view,
      status ?? null,
    ],
    queryFn: () => getGrowthActions({ data: { projectId, view, status } }),
    staleTime: STALE_TIME_MS,
    // Keeps the rows while the status filter changes, never another view's.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === projectId &&
      previousQuery.queryKey[3] === view
        ? previous
        : undefined,
  });

export const growthActionQueryOptions = (projectId: string, actionId: string) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "detail", actionId],
    queryFn: async ({ client, queryKey }) => {
      const previous = client.getQueryData<ActionDetail>(queryKey);
      const action = await getGrowthAction({ data: { projectId, actionId } });
      // A settled re-check can move the action to another list. The details are
      // left out, because refetching this query would cancel this very read.
      if (previous?.recheck.status && !action.recheck.status) {
        void client.invalidateQueries({
          queryKey: growthActionsQueryKey(projectId),
          predicate: (query) => query.queryKey[2] !== "detail",
        });
        void client.invalidateQueries({ queryKey: schemaQueryKey(projectId) });
      }
      return action;
    },
    staleTime: STALE_TIME_MS,
    refetchInterval: (query) =>
      query.state.data?.recheck.status ? 3000 : false,
  });

export const growthIssuesQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "issues"],
    queryFn: () => getGrowthIssues({ data: { projectId } }),
    staleTime: STALE_TIME_MS,
  });

export const growthIssuePagesQueryOptions = (
  projectId: string,
  auditId: string,
  issueType: string,
) =>
  queryOptions({
    queryKey: [
      ...growthActionsQueryKey(projectId),
      "issuePages",
      auditId,
      issueType,
    ],
    queryFn: () =>
      getGrowthIssuePages({ data: { projectId, auditId, issueType } }),
  });

export const growthImpactQueryOptions = (
  projectId: string,
  actionId?: string,
) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "impact", actionId ?? null],
    queryFn: () => getGrowthImpact({ data: { projectId, actionId } }),
    staleTime: STALE_TIME_MS,
  });

export const isAnalysisActive = (status: AnalysisStatus) =>
  status === "queued" || status === "running";

const ANALYSIS_POLL_MS = 5000;

export const growthAnalysesQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "analysis", "history"],
    queryFn: async ({ client, queryKey }) => {
      const previous =
        client.getQueryData<GrowthAnalysisHistoryRow[]>(queryKey);
      const rows = await listGrowthAnalyses({ data: { projectId } });
      // A run settled when a finished row is new or finished at another time.
      // This also covers resumes and runs too fast to be seen as active. The
      // history is left out, because refetching it would cancel this very read.
      const settled =
        previous &&
        rows.some((row) => {
          if (isAnalysisActive(row.status)) return false;
          const before = previous.find((item) => item.id === row.id);
          return !before || before.completedAt !== row.completedAt;
        });
      if (settled) {
        void client.invalidateQueries({
          queryKey: growthActionsQueryKey(projectId),
          predicate: (query) =>
            query.queryKey[2] !== "analysis" || query.queryKey[3] !== "history",
        });
      }
      return rows;
    },
    staleTime: STALE_TIME_MS,
    refetchInterval: (query) =>
      query.state.data?.some((row) => isAnalysisActive(row.status))
        ? ANALYSIS_POLL_MS
        : false,
  });

export const growthAnalysisQueryOptions = (
  projectId: string,
  analysisId: string,
) =>
  queryOptions({
    queryKey: [
      ...growthActionsQueryKey(projectId),
      "analysis",
      "result",
      analysisId,
    ],
    queryFn: () => getGrowthAnalysis({ data: { projectId, analysisId } }),
    staleTime: STALE_TIME_MS,
    refetchInterval: (query) => {
      const status = query.state.data?.analysis.status;
      return status && isAnalysisActive(status) ? ANALYSIS_POLL_MS : false;
    },
  });

// Never cached: the cost and the missing inputs change with the project.
export const analysisEstimateQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "analysisEstimate"],
    queryFn: () => estimateGrowthAnalysis({ data: { projectId } }),
    staleTime: 0,
    gcTime: 0,
  });

// Outside the actions key, so an edit does not reload the members.
export const assignableMembersQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["assignableMembers", projectId],
    queryFn: () => listAssignableMembers({ data: { projectId } }),
  });

/** Reloads the actions and the features their steps write to. */
export function invalidateActionData(
  queryClient: QueryClient,
  projectId: string,
) {
  void queryClient.invalidateQueries({ queryKey: contentQueryKey(projectId) });
  void queryClient.invalidateQueries({ queryKey: schemaQueryKey(projectId) });
  return queryClient.invalidateQueries({
    queryKey: growthActionsQueryKey(projectId),
  });
}

const changedText = (to: UserActionStatus, changed: number) =>
  `${changed} action${changed === 1 ? "" : "s"} set to ${STATUS_LABELS[to]}.`;

export function useChangeActionStatus(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      actionIds,
      to,
    }: {
      actionIds: string[];
      to: UserActionStatus;
    }) => {
      let changed = 0;
      const skipped: { actionId: string; reason: string }[] = [];
      for (const batch of chunk(actionIds, MAX_STATUS_IDS)) {
        try {
          const result = await changeGrowthActionStatus({
            data: { projectId, actionIds: batch, to },
          });
          changed += result.changed;
          skipped.push(...result.skipped);
        } catch (error) {
          if (changed === 0) throw error;
          throw new Error(
            `${changedText(to, changed)} The rest failed: ${getStandardErrorMessage(error)}`,
            { cause: error },
          );
        }
      }
      return { changed, skipped };
    },
    onSuccess: ({ changed, skipped }, { to }) => {
      const skippedNote = skipped.length
        ? ` ${skipped.length} ${skipped.length === 1 ? "was" : "were"} skipped: ${skipped[0].reason}`
        : "";
      if (changed === 0) {
        toast.warning(`No actions were changed.${skippedNote}`);
      } else {
        toast.success(`${changedText(to, changed)}${skippedNote}`);
      }
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not change the status."),
      );
    },
    // Also after an error: an earlier batch may have been written.
    onSettled: () => invalidateActionData(queryClient, projectId),
  });
}

export function useUpdateAction(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { actionId: string; patch: GrowthActionPatch }) =>
      updateGrowthAction({ data: { projectId, ...input } }),
    onSuccess: (action) => {
      queryClient.setQueryData(
        growthActionQueryOptions(projectId, action.id).queryKey,
        action,
      );
    },
    onError: (error, { patch }) => {
      const code = getErrorCode(error);
      toast.error(
        patch.targets && code === "CONFLICT"
          ? "The targets were not added. This action already has targets, or another action covers the same work."
          : patch.targets && code === "VALIDATION_ERROR"
            ? "Could not save the action. Check the assignee and the page URLs."
            : patch.assigneeUserId && code === "VALIDATION_ERROR"
              ? "Could not assign that person. They may no longer be a member."
              : getStandardErrorMessage(error, "Could not save the action."),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
    },
  });
}

export function useCreateAction(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: GrowthActionCreate) =>
      createGrowthAction({ data: { projectId, ...input } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
    },
    onError: (error) => {
      toast.error(
        getErrorCode(error) === "VALIDATION_ERROR"
          ? "Could not create the action. Check the assignee and the page URLs."
          : getStandardErrorMessage(error, "Could not create the action."),
      );
    },
  });
}
