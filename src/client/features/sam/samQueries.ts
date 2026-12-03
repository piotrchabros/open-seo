import { queryOptions } from "@tanstack/react-query";
import { queryClient } from "@/client/tanstack-db";
import { getSamToolApproval, listSamSessions } from "@/serverFunctions/sam";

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
