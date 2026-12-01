import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SkeletonTableRows } from "@/client/components/SkeletonPresets";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import type { AiEngine, AiTrackerState } from "@/shared/ai-visibility";
import { BiggestMovers } from "./BiggestMovers";
import { CitationQualitySplit } from "./CitationQualitySplit";
import { EngineFilter } from "./EngineFilter";
import { PromptDateRange, PromptRange, promptPeriod } from "./PromptDateRange";
import { SentimentSplit } from "./SentimentSplit";
import { VisibilityByEngineChart } from "./VisibilityByEngineChart";
import { VisibilityByGroupTable } from "./VisibilityByGroupTable";
import { VisibilityMetricCards } from "./VisibilityMetricCards";
import {
  AiQueryError,
  aiMetricsQueryOptions,
  aiMoversQueryOptions,
} from "./shared";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border">
      <h3 className="bg-muted/30 px-4 py-2 text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

export function VisibilityOverview({
  projectId,
  state,
  collecting,
}: {
  projectId: string;
  state: AiTrackerState;
  collecting: boolean;
}) {
  const [period, setPeriod] = useState(() => promptPeriod());
  const [selectedEngines, setSelectedEngines] = useState<AiEngine[] | null>(
    null,
  );
  const engines = selectedEngines ?? state.engines;
  // Metrics need a window, so "All" runs from the tracker's creation to today.
  const all = period.preset === PromptRange.All;
  const from = all
    ? (state.tracker?.createdAt.slice(0, 10) ?? "1970-01-01")
    : period.start;
  const to = all ? new Date().toISOString().slice(0, 10) : period.end;
  const window = { from, to, engines };
  const metricsQuery = useQuery(aiMetricsQueryOptions(projectId, window));
  const moversQuery = useQuery(aiMoversQueryOptions(projectId, window));
  const error = metricsQuery.error ?? moversQuery.error;
  const metrics = metricsQuery.data;
  const movers = moversQuery.data;
  return (
    <>
      <DataTableToolbar>
        <PromptDateRange value={period} onChange={setPeriod} />
        {state.engines.length > 1 && (
          <EngineFilter
            label="Filter overview by engine"
            engines={state.engines}
            value={engines}
            onChange={setSelectedEngines}
          />
        )}
      </DataTableToolbar>
      {error ? (
        <AiQueryError
          error={error}
          retry={() => {
            void metricsQuery.refetch();
            void moversQuery.refetch();
          }}
        />
      ) : !metrics || !movers ? (
        <SkeletonTableRows rows={6} columns={4} className="p-4" />
      ) : metrics.runs === 0 ? (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {collecting
            ? "Collecting the first check. Results appear here when it finishes."
            : "No completed checks in this period."}
        </p>
      ) : (
        <>
          <VisibilityMetricCards metrics={metrics} />
          <Section title="Sentiment">
            <SentimentSplit
              projectId={projectId}
              sentiment={metrics.overall.sentiment}
              mentions={metrics.overall.mentions}
            />
          </Section>
          <Section title="Citation quality">
            <CitationQualitySplit
              projectId={projectId}
              split={metrics.overall.citationQuality}
              citations={metrics.overall.citations}
            />
          </Section>
          <Section title="Visibility by engine">
            <VisibilityByEngineChart rows={metrics.byEngine} />
          </Section>
          <Section title="Topics and prompts">
            <VisibilityByGroupTable
              projectId={projectId}
              byTopic={metrics.byTopic}
              byPrompt={metrics.byPrompt}
            />
          </Section>
          <Section title="Biggest movers">
            <BiggestMovers projectId={projectId} movers={movers} />
          </Section>
        </>
      )}
    </>
  );
}
