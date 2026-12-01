import { queryOptions } from "@tanstack/react-query";
import {
  estimateBrandAnalysis,
  getBrandAnalysis,
  getBrandGapEvidence,
} from "@/serverFunctions/brandAnalysis";

export type BrandAnalysisData = Awaited<ReturnType<typeof getBrandAnalysis>>;

const isPending = (status: string | undefined) =>
  status === "queued" || status === "running";

export const brandAnalysisQueryKey = (projectId: string) =>
  ["brand-analysis", projectId] as const;

export const brandAnalysisQueryOptions = (projectId: string, runId?: string) =>
  queryOptions({
    queryKey: [...brandAnalysisQueryKey(projectId), "view", runId ?? "latest"],
    queryFn: () => getBrandAnalysis({ data: { projectId, runId } }),
    refetchInterval: (query) =>
      isPending(query.state.data?.run?.status) ? 3000 : false,
  });

export const brandAnalysisEstimateQueryOptions = (
  projectId: string,
  from: string,
  to: string,
) =>
  queryOptions({
    queryKey: [...brandAnalysisQueryKey(projectId), "estimate", from, to],
    queryFn: () => estimateBrandAnalysis({ data: { projectId, from, to } }),
  });

export const brandGapEvidenceQueryOptions = (
  projectId: string,
  topicId: string,
) =>
  queryOptions({
    queryKey: [...brandAnalysisQueryKey(projectId), "evidence", topicId],
    queryFn: () => getBrandGapEvidence({ data: { projectId, topicId } }),
  });
