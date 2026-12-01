import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import type { ErrorCode } from "@/shared/error-codes";
import { AnalysisHistory } from "./AnalysisHistory";
import { BrandAnalysisHeader } from "./BrandAnalysisHeader";
import { BrandAnalysisSummaryCards } from "./BrandAnalysisSummaryCards";
import { ConsistencyAuditList } from "./ConsistencyAuditList";
import { ContextGapTable } from "./ContextGapTable";
import { GapSeverityChart } from "./GapSeverityChart";
import { SentimentTrendChart } from "./SentimentTrendChart";
import { brandAnalysisQueryOptions } from "./queries";

export function BrandAnalysisPage({
  projectId,
  runId,
  onRunChange,
}: {
  projectId: string;
  runId?: string;
  onRunChange: (id: string) => void;
}) {
  const query = useQuery(brandAnalysisQueryOptions(projectId, runId));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Brand Analysis"
        description="See how AI assistants talk about your brand: sentiment, contradictions with your own facts, and topics where competitors are recommended instead of you."
      />
      <QueryState query={query} errorFallback="Could not load brand analysis.">
        {(data) => {
          const status = data.run?.status;
          return (
            <>
              <BrandAnalysisHeader
                projectId={projectId}
                data={data}
                onRunStarted={onRunChange}
              />
              {data.runs.length === 0 ? (
                <EmptyState
                  title="No brand analysis yet"
                  description="Run an analysis to see how AI assistants describe your brand, which statements contradict your own facts, and the topics where competitors are recommended instead of you."
                />
              ) : status === "queued" || status === "running" ? (
                <Alert>
                  <AlertDescription>
                    This analysis is still running. Results appear here
                    automatically when it finishes.
                  </AlertDescription>
                </Alert>
              ) : status === "failed" ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    {`This analysis failed.${failureReason(data.run?.error ?? null)} Run it again, or pick an earlier run from the history.`}
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  <BrandAnalysisSummaryCards
                    counts={data.counts}
                    sentimentTrend={data.sentimentTrend}
                    brandMentioned={data.brandMentioned}
                    consistencyAudited={data.run?.consistencyAudited ?? null}
                  />
                  <div className="grid gap-4 lg:grid-cols-2">
                    <SentimentTrendChart trend={data.sentimentTrend} />
                    <GapSeverityChart points={data.gapsBySeverity} />
                  </div>
                  <ContextGapTable projectId={projectId} topics={data.topics} />
                  <ConsistencyAuditList
                    projectId={projectId}
                    statements={data.statements}
                    brandMentioned={data.brandMentioned}
                    consistencyAudited={data.run?.consistencyAudited ?? null}
                  />
                </>
              )}
              <AnalysisHistory
                runs={data.runs}
                selectedRunId={data.run?.id}
                onSelect={onRunChange}
              />
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

function failureReason(code: ErrorCode | null) {
  return code && code !== "INTERNAL_ERROR"
    ? ` ${getStandardErrorMessage(new Error(code))}`
    : "";
}
