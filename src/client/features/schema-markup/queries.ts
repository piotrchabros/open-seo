import { queryOptions } from "@tanstack/react-query";
import { getSchemaOverview } from "@/serverFunctions/schema";
import type { SchemaOverviewFilters } from "@/types/schemas/schemaMarkup";

export const schemaQueryKey = (projectId: string) =>
  ["schema", projectId] as const;

export const schemaOverviewQueryOptions = (
  projectId: string,
  filters: SchemaOverviewFilters,
) =>
  queryOptions({
    queryKey: [...schemaQueryKey(projectId), "overview", filters],
    queryFn: () => getSchemaOverview({ data: { projectId, ...filters } }),
    refetchInterval: (query) =>
      query.state.data?.history.some(
        (check) => check.status === "queued" || check.status === "running",
      )
        ? 3000
        : false,
  });
