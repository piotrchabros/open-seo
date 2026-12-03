// A leaf: content and schema-markup import it, and queries.ts imports theirs.
export const growthActionsQueryKey = (projectId: string) =>
  ["growthActions", projectId] as const;
