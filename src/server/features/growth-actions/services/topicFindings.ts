// Pure: turns the topics behind actions into action candidates, one per topic.
import type {
  ActionTopic,
  StoredTopic,
} from "@/server/features/content-plan/types";
import type {
  ActionCandidate,
  CandidateTarget,
  StoredAction,
  StoredSource,
} from "@/server/features/growth-actions/types";
import { actionKeyContentTopic, actionKeyOptimize } from "@/shared/action-keys";
import type { ContentItemStatus } from "@/types/schemas/content";
import type { TopicReasonKey } from "@/types/schemas/contentPlan";
import type { EffortLevel } from "@/types/schemas/growthActions";
import { isLive } from "./contentFindings";

type TopicActionType = "content" | "optimize";

const RULES: Record<
  TopicActionType,
  {
    effort: EffortLevel;
    theme: string;
    title: (name: string) => string;
    steps: string;
  }
> = {
  content: {
    effort: "large",
    theme: "Content topics",
    title: (name) => `Write an article for "${name}"`,
    steps:
      "1. Start the article from this action: its brief lists the topic's keywords and questions.\n2. Answer the main question in the first paragraph, then add the details only your company can give.\n3. Review the draft and publish it on your site.\n4. Save the published URL in Content.",
  },
  optimize: {
    effort: "medium",
    theme: "Page improvements",
    title: (name) => `Improve "${name}"`,
    steps:
      "1. Compare the page with the topic's keywords and questions.\n2. Add the missing facts, examples and direct answers.\n3. Publish the new version at the same URL.",
  },
};

const REASONS: Record<TopicReasonKey, string> = {
  not_scored: "This topic is in your content plan and is not scored yet.",
  ranks_well: "Your page already ranks well for this topic.",
  own_page: "You have a page for this topic that can rank higher.",
  cannibalization: "Several of your pages compete for this topic's keywords.",
  no_own_page: "No page of yours covers this topic.",
  own_pages_unknown:
    "This topic is in your content plan. Your pages could not be checked for it.",
};

const topicSourceKey = (topicId: string) => `topic:${topicId}`;

/** The kind and key of a topic's action: one page is improved once, whoever reports it. */
export function topicActionKey(
  topic: Pick<
    StoredTopic,
    "id" | "recommendation" | "targetUrl" | "targetUrlKey"
  >,
): { type: TopicActionType; dedupeKey: string } {
  return topic.recommendation !== "new_page" &&
    topic.targetUrl &&
    topic.targetUrlKey
    ? { type: "optimize", dedupeKey: actionKeyOptimize(topic.targetUrlKey, "") }
    : { type: "content", dedupeKey: actionKeyContentTopic(topic.id) };
}

function targetsOf(
  topic: ActionTopic,
  type: TopicActionType,
): CandidateTarget[] {
  const none = { promptId: null, url: null, keyword: null };
  if (type === "optimize") {
    const { targetUrl: url, targetUrlKey } = topic;
    return url && targetUrlKey
      ? [{ ...none, kind: "page", targetKey: targetUrlKey, label: url, url }]
      : [];
  }
  const keyword = topic.mainKeyword;
  return keyword
    ? [
        {
          ...none,
          kind: "keyword",
          targetKey: `keyword:${keyword.toLowerCase()}`,
          label: keyword,
          keyword,
        },
      ]
    : [];
}

export function topicCandidate(input: {
  projectId: string;
  topic: ActionTopic;
  type: TopicActionType;
  dedupeKey: string;
  state: "open" | "resolved";
  seenAt: string;
}): ActionCandidate {
  const { projectId, topic, type, dedupeKey, state, seenAt } = input;
  const rule = RULES[type];
  const sourceKey = topicSourceKey(topic.id);
  const title = rule.title(topic.name).slice(0, 200);
  const reason = REASONS[topic.reasonKey];
  const gaps = [topic.factorCompetitorGap, topic.factorAiVisibility].filter(
    (gap) => gap !== null,
  );
  return {
    dedupeKey,
    type,
    theme: rule.theme,
    title,
    reason,
    steps: rule.steps,
    effort: rule.effort,
    factors: {
      demand: topic.factorDemand,
      gap: gaps.length > 0 ? Math.max(...gaps) : null,
      business: topic.factorFit,
    },
    smallSample: false,
    sources: [
      {
        sourceKey,
        kind: "topic",
        state,
        closedAs: null,
        label: title,
        seenAt,
        contentRecommendationId: null,
        schemaRecommendationId: null,
        auditId: null,
        issueType: null,
        citedPageId: null,
        topicId: topic.id,
      },
    ],
    targets: targetsOf(topic, type),
    evidence: [
      {
        evidenceKey: `finding:${sourceKey}`,
        sourceKey,
        position: 0,
        kind: "finding",
        label: title,
        valueText:
          topic.reasonKey === "not_scored"
            ? reason
            : `Score ${topic.score} of 100. ${reason}`,
        provenance: "estimated",
        fromDate: null,
        observedAt: topic.updatedAt,
        sampleSize: null,
        engines: null,
        href: `/p/${projectId}/content?tab=topics`,
      },
    ],
  };
}

/**
 * A topic is resolved while its action's article is live. `seenAt` never
 * follows the topic's `updatedAt`: a rescore or a rename is no news and must
 * not reopen a finished action.
 */
export function topicCandidates(input: {
  projectId: string;
  topics: ActionTopic[];
  actions: StoredAction[];
  items: { id: string; status: ContentItemStatus; updatedAt: string }[];
  storedSource: (sourceKey: string) => StoredSource | undefined;
}): ActionCandidate[] {
  const actionById = new Map(input.actions.map((a) => [a.id, a]));
  const itemById = new Map(input.items.map((item) => [item.id, item]));
  return input.topics.flatMap((topic) => {
    const stored = input.storedSource(topicSourceKey(topic.id));
    // Sources are never moved, so the stored one decides after a merge.
    const owner = actionById.get(stored?.actionId ?? topic.actionId ?? "");
    // The topic's score must not bring a dismissed action back.
    if (!owner || owner.status === "dismissed") return [];

    const item = itemById.get(owner.contentItemId ?? "");
    const state = item && isLive(item.status) ? "resolved" : "open";
    const wasResolved = stored?.state === "resolved";
    // An un-accepted, rejected or merged topic no longer changes the action,
    // nor does one whose page is now another than the action's.
    const describesAction =
      topic.status === "accepted" &&
      (owner.type !== "optimize" ||
        topicActionKey(topic).dedupeKey === owner.dedupeKey);
    if (!describesAction && state === "open" && !wasResolved) return [];

    return topicCandidate({
      projectId: input.projectId,
      topic,
      type: owner.type === "optimize" ? "optimize" : "content",
      dedupeKey: owner.dedupeKey,
      state,
      // An article taken back to draft is news, so its action returns.
      seenAt:
        state === "open" && wasResolved && item
          ? item.updatedAt
          : topic.createdAt,
    });
  });
}
