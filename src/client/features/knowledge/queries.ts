import { queryOptions } from "@tanstack/react-query";
import { listKnowledge } from "@/serverFunctions/knowledge";
import type { KnowledgeListBase } from "@/types/schemas/knowledge";

export const knowledgeQueryKey = (projectId: string) =>
  ["knowledge", projectId] as const;

export const knowledgeListQueryOptions = (
  projectId: string,
  base: KnowledgeListBase,
) =>
  queryOptions({
    queryKey: [...knowledgeQueryKey(projectId), base],
    queryFn: () => listKnowledge({ data: { projectId, base } }),
    refetchInterval: (query) =>
      query.state.data?.documents.some((doc) => doc.status === "processing")
        ? 3000
        : false,
  });
