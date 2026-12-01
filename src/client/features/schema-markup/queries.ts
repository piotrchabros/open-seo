import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
} from "@tanstack/react-query";
import { getSchemaOverview, listSchemaChecks } from "@/serverFunctions/schema";
import type { SchemaOverviewFilters } from "@/types/schemas/schemaMarkup";

export const schemaQueryKey = (projectId: string) =>
  ["schema", projectId] as const;

const isActive = (status: string | undefined) =>
  status === "queued" || status === "running";

export const schemaOverviewQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...schemaQueryKey(projectId), "overview"],
    queryFn: () => getSchemaOverview({ data: { projectId } }),
    refetchInterval: (query) =>
      isActive(query.state.data?.latestCheck?.status) ? 3000 : false,
  });

export const schemaChecksInfiniteOptions = (
  projectId: string,
  filters: SchemaOverviewFilters,
) =>
  infiniteQueryOptions({
    queryKey: [...schemaQueryKey(projectId), "history", filters],
    queryFn: ({ pageParam }) =>
      listSchemaChecks({ data: { projectId, ...filters, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.checks.some((check) => isActive(check.status)),
      )
        ? 3000
        : false,
  });
