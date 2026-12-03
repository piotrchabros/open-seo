import { queryOptions } from "@tanstack/react-query";
import { queryClient } from "@/client/tanstack-db";
import {
  getAgentSuggestions,
  getSamToolApproval,
  listSamSessions,
} from "@/serverFunctions/sam";

export const samSessionsQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["samSessions", projectId],
    queryFn: () => listSamSessions({ data: { projectId } }),
  });

export function invalidateSamSessions(projectId: string) {
  return queryClient.invalidateQueries({
    queryKey: samSessionsQueryOptions(projectId).queryKey,
  });
}

export const samSuggestionsQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["samSuggestions", projectId],
    queryFn: () => getAgentSuggestions({ data: { projectId } }),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

// The approval card's effect and cost: always read fresh, never cached across
// cards, so the user decides on the figure the server computes right now.
export const samApprovalQueryOptions = (
  input: Parameters<typeof getSamToolApproval>[0]["data"],
) =>
  queryOptions({
    queryKey: ["samApproval", input],
    queryFn: () => getSamToolApproval({ data: input }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
