import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
} from "@tanstack/react-query";
import {
  getReadinessAudit,
  getReadinessOverview,
  listReadinessAudits,
} from "@/serverFunctions/readiness";

const isPending = (status: string | undefined) =>
  status === "queued" || status === "running";

export const readinessQueryKey = (projectId: string) =>
  ["readiness", projectId] as const;

export const readinessOverviewQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...readinessQueryKey(projectId), "overview"],
    queryFn: () => getReadinessOverview({ data: { projectId } }),
    refetchInterval: (query) =>
      isPending(query.state.data?.lastAudit?.status) ? 3000 : false,
  });

export const readinessAuditsInfiniteOptions = (
  projectId: string,
  url?: string,
) =>
  infiniteQueryOptions({
    queryKey: [...readinessQueryKey(projectId), "audits", url ?? ""],
    queryFn: ({ pageParam }) =>
      listReadinessAudits({ data: { projectId, cursor: pageParam, url } }),
    placeholderData: keepPreviousData,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

export const readinessAuditQueryOptions = (
  projectId: string,
  auditId: string,
) =>
  queryOptions({
    queryKey: [...readinessQueryKey(projectId), "audit", auditId],
    queryFn: () => getReadinessAudit({ data: { projectId, auditId } }),
    refetchInterval: (query) =>
      isPending(query.state.data?.audit.status) ? 3000 : false,
  });
