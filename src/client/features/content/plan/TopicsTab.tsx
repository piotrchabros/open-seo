import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { providerCost } from "@/client/features/ai-visibility/shared";
import { formatDay } from "@/client/features/growth-actions/labels";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { refreshTopicSearchData } from "@/serverFunctions/contentPlan";
import { LOCATIONS } from "@/shared/keyword-locations";
import {
  CANNIBALIZATION_DAYS,
  type ContentTopicList,
} from "@/types/schemas/contentPlan";
import { contentQueryKey, contentTopicsQueryOptions } from "../queries";
import { PARTIAL_REASON_LABELS } from "./labels";
import { SetAsideList } from "./SetAsideList";
import { TopicBuildDialog } from "./TopicBuildDialog";
import { TopicSheet } from "./TopicSheet";
import { TopicsTable } from "./TopicsTable";

type Build = NonNullable<ContentTopicList["build"]>;
type Days = (typeof CANNIBALIZATION_DAYS)[number];

const PERIODS = CANNIBALIZATION_DAYS.map((days) => ({
  value: days,
  label: `Last ${days} days`,
}));

export function TopicsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const topicsQuery = useQuery(contentTopicsQueryOptions(projectId));
  const [topicId, setTopicId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const status = topicsQuery.data?.build?.status;
  const buildActive = status === "queued" || status === "running";

  // The list polls during a build; the opened topics are old once it ends.
  useEffect(() => {
    if (buildActive) return;
    void queryClient.invalidateQueries({
      queryKey: [...contentQueryKey(projectId), "topic"],
    });
  }, [buildActive, projectId, queryClient]);

  return (
    <div className="space-y-4">
      <QueryState query={topicsQuery} errorFallback="Could not load topics.">
        {(list) =>
          !list.build && list.topics.length === 0 ? (
            <EmptyState
              title="No topics yet"
              description="Build topics from your Search Console queries, saved keywords and competitors. You see the cost before anything is bought."
              action={
                <Button onClick={() => setConfirming(true)}>
                  Build topics
                </Button>
              }
            />
          ) : (
            <>
              <TopicsHeader
                projectId={projectId}
                list={list}
                buildActive={buildActive}
                onBuild={() => setConfirming(true)}
              />
              <TopicsTable
                projectId={projectId}
                topics={list.topics}
                activeTopicId={topicId}
                onOpen={setTopicId}
              />
              {list.setAside.length > 0 ? (
                <SetAsideList
                  projectId={projectId}
                  keywords={list.setAside}
                  topics={list.topics}
                />
              ) : null}
            </>
          )
        }
      </QueryState>
      <TopicSheet
        projectId={projectId}
        topicId={topicId}
        topics={topicsQuery.data?.topics ?? []}
        buildActive={buildActive}
        onClose={() => setTopicId(null)}
      />
      {confirming ? (
        <TopicBuildDialog
          projectId={projectId}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}

function TopicsHeader({
  projectId,
  list,
  buildActive,
  onBuild,
}: {
  projectId: string;
  list: ContentTopicList;
  buildActive: boolean;
  onBuild: () => void;
}) {
  const queryClient = useQueryClient();
  const { build, market, missing, searchPeriod } = list;
  const refresh = useMutation({
    mutationFn: (days: Days) =>
      refreshTopicSearchData({ data: { projectId, days } }),
    onSuccess: ({ refreshed }) => {
      if (refreshed) toast.success("Search Console data refreshed");
      else
        toast.warning(
          "Search Console could not be read. Check that it is connected, then try again.",
        );
    },
    onError: (error) =>
      toast.error(
        getErrorCode(error) === "CONFLICT"
          ? "Topics are being built. Try again when the build is done."
          : getStandardErrorMessage(error, "Could not refresh the data."),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: contentQueryKey(projectId) }),
  });
  const days = refresh.isPending ? refresh.variables : searchPeriod.days;
  const currentDays = CANNIBALIZATION_DAYS.find((d) => d === days) ?? 90;
  const disabled = buildActive || refresh.isPending;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          Market: {LOCATIONS[market.locationCode] ?? market.locationCode} ·{" "}
          {market.languageCode}
        </Badge>
        {build?.groupingMode === "rule" ? (
          <Badge variant="secondary">Simple grouping</Badge>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select
            items={PERIODS}
            value={currentDays}
            disabled={disabled}
            onValueChange={(next) => {
              if (next && next !== currentDays) refresh.mutate(next);
            }}
          >
            <SelectTrigger size="sm" aria-label="Search Console period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((period) => (
                <SelectItem key={period.value} value={period.value}>
                  {period.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            disabled={buildActive}
            pending={refresh.isPending}
            onClick={() => refresh.mutate(currentDays)}
          >
            Refresh Search Console data
          </Button>
          <Button size="sm" disabled={disabled} onClick={onBuild}>
            {build ? "Rebuild topics" : "Build topics"}
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {searchPeriod.from && searchPeriod.to
          ? `Search Console data from ${formatDay(searchPeriod.from)} to ${formatDay(searchPeriod.to)}. `
          : null}
        Volume is a monthly estimate for this market and is never added to
        Search Console numbers.
        {missing.includes("keyword_data")
          ? " No volume or difficulty data yet."
          : null}
        {missing.includes("competitors")
          ? " No competitor keywords yet."
          : null}
      </p>
      {build ? <BuildStatus build={build} /> : null}
      {missing.includes("search_console") && !buildActive ? (
        <Alert variant="warning">
          <AlertTitle>This project's own data is missing</AlertTitle>
          <AlertDescription>
            There is no Search Console data, so positions, clicks and competing
            pages are unknown.{" "}
            <Link
              to="/p/$projectId/settings/integrations"
              params={{ projectId }}
            >
              Check the Search Console connection
            </Link>
            , then build the topics again.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function BuildStatus({ build }: { build: Build }) {
  const numbers = [
    build.keywordCount === null
      ? null
      : `${build.keywordCount.toLocaleString()} keywords.`,
    `Cost ${providerCost(build.actualCostUsd)} of up to ${providerCost(build.estimatedCostUsd)}.`,
  ]
    .filter(Boolean)
    .join(" ");
  if (build.status === "queued" || build.status === "running") {
    return (
      <Alert variant="info">
        <AlertTitle>Building topics…</AlertTitle>
        <AlertDescription>
          This can take a few minutes. The page updates by itself. {numbers}
        </AlertDescription>
      </Alert>
    );
  }
  const day = formatDay(build.completedAt ?? build.createdAt);
  if (build.status === "completed") {
    return (
      <p className="text-sm text-muted-foreground">
        Built {day}. {numbers}
      </p>
    );
  }
  return (
    <Alert variant="warning">
      <AlertTitle>
        {build.status === "partial"
          ? `The build of ${day} is incomplete`
          : `The build of ${day} stopped before it finished`}
      </AlertTitle>
      <AlertDescription>
        {build.partialReason
          ? `${PARTIAL_REASON_LABELS[build.partialReason]}. `
          : null}
        {build.error
          ? `${getStandardErrorMessage(new Error(build.error))} `
          : null}
        {numbers}
      </AlertDescription>
    </Alert>
  );
}
