import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { EngineLabel } from "@/client/features/ai-visibility/EngineLabel";
import {
  PromptDateRange,
  PromptRange,
  promptPeriod,
} from "@/client/features/ai-visibility/PromptDateRange";
import { aiTrackerQueryOptions } from "@/client/features/ai-visibility/shared";
import { formatCount } from "@/shared/format";
import {
  AI_AD_ENGINES,
  AI_ENGINE_LABELS,
  type AiEngine,
} from "@/shared/ai-visibility";
import { AiAdsPlacementsTable } from "./AiAdsPlacementsTable";
import { aiAdsQueryOptions, type AiAdsData } from "./queries";

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

function InsightCard({
  projectId,
  insight,
}: {
  projectId: string;
  insight: AiAdsData["insights"][number];
}) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3">
        {insight.kind === "free_prompts" ? (
          <Badge variant="success">Opportunity</Badge>
        ) : (
          <Badge variant="secondary">New</Badge>
        )}
        <p className="min-w-0 flex-1 text-sm">{insight.text}</p>
        {insight.kind === "free_prompts" && insight.prompts.length > 0 ? (
          <Popover>
            <PopoverTrigger render={<Button variant="outline" size="sm" />}>
              Show free prompts
            </PopoverTrigger>
            <PopoverContent className="w-80">
              <ul className="space-y-1.5 text-sm">
                {insight.prompts.map((prompt) => (
                  <li key={prompt.id}>
                    {/* Should point at Prompt Intelligence once it can filter by prompt (T291). */}
                    <Link
                      to="/p/$projectId/ai-visibility/prompts/$promptId"
                      params={{ projectId, promptId: prompt.id }}
                      className="hover:underline"
                    >
                      {prompt.text}
                    </Link>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AiAdsResults({
  projectId,
  data,
  trackAds,
}: {
  projectId: string;
  data: AiAdsData;
  trackAds: boolean;
}) {
  if (!data.collected) {
    if (!AI_AD_ENGINES.some((e) => e === data.engine)) {
      return (
        <EmptyState
          title={`Ads are not collected for ${AI_ENGINE_LABELS[data.engine]}`}
          description="Ads are collected for Google AI Overview and AI Mode only."
        />
      );
    }
    if (!trackAds) {
      return (
        <EmptyState
          title="Ad tracking is off"
          description="Ads are recorded only while ad tracking is on."
          action={
            <Button
              variant="outline"
              render={
                <Link to="/p/$projectId/ai-visibility" params={{ projectId }} />
              }
            >
              Turn on Track ads in tracking settings
            </Button>
          }
        />
      );
    }
    return (
      <EmptyState
        title="No answers with ad data in this period yet"
        description="Tracking starts when enabled; earlier runs cannot be reconstructed."
      />
    );
  }

  const { monetized, creatives } = data;
  const share = monetized.total
    ? Math.round((monetized.n / monetized.total) * 100)
    : 0;
  const delta = `${creatives.delta > 0 ? "+" : ""}${formatCount(creatives.delta)}`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Monetized prompts"
          value={`${formatCount(monetized.n)} of ${formatCount(monetized.total)} (${share}%)`}
        />
        <StatCard label="Advertisers" value={formatCount(data.advertisers)} />
        <StatCard
          label="Active creatives"
          value={`${formatCount(creatives.n)} (${delta})`}
        />
        <StatCard
          label="New advertisers"
          value={formatCount(data.newAdvertisers)}
        />
      </div>
      {data.insights.map((insight) => (
        <InsightCard
          key={insight.kind}
          projectId={projectId}
          insight={insight}
        />
      ))}
      {data.placements.length === 0 ? (
        <EmptyState
          title="No ads in this period"
          description="This category isn't monetized yet. Tracking starts when enabled; earlier runs cannot be reconstructed."
        />
      ) : (
        <AiAdsPlacementsTable placements={data.placements} />
      )}
    </>
  );
}

export function AiAdsPage({
  projectId,
  engine,
  onEngineChange,
}: {
  projectId: string;
  engine?: AiEngine;
  onEngineChange: (engine: AiEngine) => void;
}) {
  const trackerQuery = useQuery(aiTrackerQueryOptions(projectId));
  const [period, setPeriod] = useState(() => promptPeriod());

  return (
    <>
      <PageHeader
        title="AI Ads"
        description="Who advertises in AI answers for your tracked prompts."
      />
      <QueryState
        query={trackerQuery}
        errorFallback="Could not load prompt tracking."
      >
        {(state) => {
          if (!state.configured || !state.tracker) {
            return (
              <EmptyState
                title="Set up prompt tracking first"
                description="AI Ads reads the answers your tracked prompts collect."
                action={
                  <Button
                    variant="outline"
                    render={
                      <Link
                        to="/p/$projectId/ai-visibility"
                        params={{ projectId }}
                      />
                    }
                  >
                    Set up prompt tracking
                  </Button>
                }
              />
            );
          }
          const selected: AiEngine =
            engine ??
            AI_AD_ENGINES.find((e) => state.engines.includes(e)) ??
            "google_ai_overview";
          // The window needs dates, so "All" runs from the tracker's creation to today.
          const all = period.preset === PromptRange.All;
          const from = all
            ? state.tracker.createdAt.slice(0, 10)
            : period.start;
          const to = all ? new Date().toISOString().slice(0, 10) : period.end;
          const engineItems = state.engines.map((value) => ({
            value,
            label: AI_ENGINE_LABELS[value],
          }));
          return (
            <>
              <DataTableToolbar>
                <Select
                  items={engineItems}
                  value={selected}
                  onValueChange={(value) => {
                    const item = engineItems.find((i) => i.value === value);
                    if (item) onEngineChange(item.value);
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Engine">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {state.engines.map((value) => (
                      <SelectItem key={value} value={value}>
                        <EngineLabel engine={value} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <PromptDateRange value={period} onChange={setPeriod} />
              </DataTableToolbar>
              <AiAdsBody
                projectId={projectId}
                window={{ engine: selected, from, to }}
                trackAds={state.tracker.trackAds}
              />
            </>
          );
        }}
      </QueryState>
    </>
  );
}

function AiAdsBody({
  projectId,
  window,
  trackAds,
}: {
  projectId: string;
  window: { engine: AiEngine; from: string; to: string };
  trackAds: boolean;
}) {
  const adsQuery = useQuery(aiAdsQueryOptions(projectId, window));
  return (
    <QueryState query={adsQuery} errorFallback="Could not load AI ads.">
      {(data) => (
        <AiAdsResults projectId={projectId} data={data} trackAds={trackAds} />
      )}
    </QueryState>
  );
}
