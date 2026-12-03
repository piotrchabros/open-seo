import { useEffect, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExpandableList } from "@/client/components/ExpandableList";
import { Markdown } from "@/client/components/Markdown";
import { QueryState } from "@/client/components/QueryState";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Badge } from "@/client/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { Skeleton } from "@/client/components/ui/skeleton";
import { formatDay } from "@/client/features/growth-actions/labels";
import { getErrorCode } from "@/client/lib/error-messages";
import type { ContentTopicDetail } from "@/types/schemas/contentPlan";
import { contentTopicQueryOptions } from "../queries";
import {
  NO_DATA,
  PLAN_STATUS_LABELS,
  REASON_LABELS,
  RECOMMENDATION_LABELS,
  TOPIC_STATUS_LABELS,
  type TopicRow,
} from "./labels";
import { KeywordPicker } from "./SetAsideList";
import { TopicTitles } from "./TopicTitles";
import { TopicActions } from "./TopicActions";

const LINK_CLASS =
  "inline-flex items-center gap-1 break-all underline-offset-4 hover:underline";

const FACTORS = [
  ["demand", "Demand"],
  ["difficulty", "Difficulty"],
  ["competitorGap", "Competitor gap"],
  ["fit", "Fit to the offer"],
  ["aiVisibility", "AI visibility gap"],
] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 text-sm">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

/** Why a topic scores as it does. A missing factor used a neutral value. */
function ScoreFactors({ topic }: { topic: TopicRow }) {
  if (topic.reasonKey === "not_scored") return <Empty>Not scored yet.</Empty>;
  const { confidence } = topic.factors;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>Score {Math.round(topic.score)} of 100.</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
        {FACTORS.map(([key, label]) => {
          const value = topic.factors[key];
          return (
            <li key={key}>
              {label}:{" "}
              {value === null
                ? `${NO_DATA}, neutral value used`
                : `${Math.round(value * 100)}%`}
            </li>
          );
        })}
        <li>
          Confidence:{" "}
          {confidence === null ? NO_DATA : `${Math.round(confidence * 100)}%`}
        </li>
      </ul>
    </div>
  );
}

function CompetingPages({ detail }: { detail: ContentTopicDetail }) {
  const { searchFrom, searchTo } = detail.topic;
  if (!searchFrom || !searchTo) return <Empty>Search Console: {NO_DATA}</Empty>;
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Search Console, {formatDay(searchFrom)} to {formatDay(searchTo)}
      </p>
      {detail.cannibalization.length === 0 ? (
        <Empty>No pages of yours compete for the same keyword.</Empty>
      ) : (
        <ExpandableList
          className="space-y-3"
          items={detail.cannibalization}
          renderItem={({ keyword, pages }) => (
            <li key={keyword} className="space-y-1" data-ph-mask>
              <p>{keyword}</p>
              <ul className="space-y-1">
                {pages.map((page) => (
                  <li key={page.url}>
                    <SafeExternalLink
                      url={page.url}
                      label={page.url}
                      className={LINK_CLASS}
                    />
                    <p className="text-xs text-muted-foreground">
                      {page.clicks.toLocaleString()} clicks,{" "}
                      {page.impressions.toLocaleString()} impressions, position{" "}
                      {page.position.toFixed(1)}
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          )}
        />
      )}
    </>
  );
}

function TopicBody({
  projectId,
  detail,
  topics,
  buildActive,
}: {
  projectId: string;
  detail: ContentTopicDetail;
  topics: TopicRow[];
  buildActive: boolean;
}) {
  const { topic, keywords, prompts, brief } = detail;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">{TOPIC_STATUS_LABELS[topic.status]}</Badge>
        {topic.plan ? (
          <Badge variant="outline">
            {PLAN_STATUS_LABELS[topic.plan.status]}, due{" "}
            {formatDay(topic.plan.dueDate)}
          </Badge>
        ) : null}
        {topic.pinned ? <Badge variant="info">Pinned</Badge> : null}
        {topic.intent ? (
          <Badge variant="outline" className="capitalize">
            {topic.intent}
          </Badge>
        ) : null}
      </div>
      <TopicActions
        projectId={projectId}
        topic={topic}
        topics={topics}
        mergeDisabled={buildActive}
      />
      <Section title="Recommendation">
        <p>
          {topic.reasonKey === "not_scored"
            ? null
            : `${RECOMMENDATION_LABELS[topic.recommendation]}: `}
          {REASON_LABELS[topic.reasonKey]}
        </p>
        {topic.targetUrl ? (
          <p data-ph-mask>
            <SafeExternalLink
              url={topic.targetUrl}
              label={topic.targetUrl}
              className={LINK_CLASS}
            />
          </p>
        ) : null}
      </Section>
      <Section title="Score">
        <ScoreFactors topic={topic} />
      </Section>
      <Section title={`Keywords (${keywords.length})`}>
        <KeywordPicker
          projectId={projectId}
          keywords={keywords}
          topics={topics.filter((other) => other.id !== topic.id)}
          allowSetAside
          moveLabel="Split or move"
        />
      </Section>
      <Section title="Your competing pages">
        <CompetingPages detail={detail} />
      </Section>
      <Section title="Related prompts">
        {prompts.length === 0 ? (
          <Empty>No related tracked prompts.</Empty>
        ) : (
          <ExpandableList
            className="space-y-1"
            items={prompts}
            renderItem={(prompt) => (
              <li key={prompt.id} data-ph-mask>
                {prompt.text}
              </li>
            )}
          />
        )}
      </Section>
      <Section title="Titles">
        <TopicTitles projectId={projectId} topicId={topic.id} />
      </Section>
      <Section title="Brief">
        {brief.missing.length > 0 ? (
          <Empty>Missing: {brief.missing.join(", ")}</Empty>
        ) : null}
        <div
          className="max-h-96 overflow-y-auto rounded-md border border-border p-3"
          data-ph-mask
        >
          <Markdown>{brief.markdown}</Markdown>
        </div>
      </Section>
    </div>
  );
}

function TopicSheetContent({
  projectId,
  topicId,
  topics,
  buildActive,
  onClose,
}: {
  projectId: string;
  topicId: string;
  topics: TopicRow[];
  buildActive: boolean;
  onClose: () => void;
}) {
  const query = useQuery({
    ...contentTopicQueryOptions(projectId, topicId),
    // A build may have changed the topic since it was last open.
    refetchOnMount: "always",
  });
  const { data } = query;
  // The same rule as the topic list: an empty topic stays only for its action.
  const gone =
    !query.isFetching &&
    (getErrorCode(query.error) === "NOT_FOUND" ||
      data?.topic.status === "merged" ||
      (data?.keywords.length === 0 && !data.topic.actionId));
  useEffect(() => {
    if (!gone) return;
    toast.info("This topic was merged or has no keywords left.", {
      id: "topic-gone",
    });
    onClose();
  }, [gone, onClose]);

  return (
    <>
      <SheetHeader className="p-6 pb-4">
        <SheetDescription>Topic</SheetDescription>
        <SheetTitle
          className="pr-8 text-lg font-semibold break-words"
          data-ph-mask
        >
          {data?.topic.name ?? "Topic details"}
        </SheetTitle>
      </SheetHeader>
      <div className="px-6 pb-6">
        <QueryState
          query={query}
          errorFallback="Could not load this topic."
          loading={
            <div className="flex flex-col gap-4" aria-busy>
              <Skeleton className="h-8" />
              <Skeleton className="h-48" />
            </div>
          }
        >
          {(detail) => (
            <TopicBody
              projectId={projectId}
              detail={detail}
              topics={topics}
              buildActive={buildActive}
            />
          )}
        </QueryState>
      </div>
    </>
  );
}

/** One topic with everything known about it and the decisions about it. */
export function TopicSheet({
  projectId,
  topicId,
  topics,
  buildActive,
  onClose,
}: {
  projectId: string;
  topicId: string | null;
  topics: TopicRow[];
  buildActive: boolean;
  onClose: () => void;
}) {
  // Focus starts on the panel, not on a button that changes the topic.
  const panelRef = useRef<HTMLDivElement>(null);
  return (
    <Sheet
      open={topicId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        ref={panelRef}
        initialFocus={panelRef}
        className="gap-0 overflow-y-auto outline-none data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {topicId ? (
          <TopicSheetContent
            key={topicId}
            projectId={projectId}
            topicId={topicId}
            topics={topics}
            buildActive={buildActive}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
