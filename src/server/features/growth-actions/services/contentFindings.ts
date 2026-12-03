// Pure: turns content recommendations into action candidates, one per row.
import { sortBy } from "remeda";
import {
  actionKeyContentItem,
  actionKeyContentPrompt,
  actionKeyIndexing,
  actionKeyOptimize,
  actionKeySponsor,
  actionUrlKey,
} from "@/shared/action-keys";
import type { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import type { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type {
  ActionCandidate,
  CandidateEvidence,
  CandidateSource,
  CandidateTarget,
  StoredAction,
  StoredSource,
} from "@/server/features/growth-actions/types";
import type { ContentRecommendationType } from "@/types/schemas/content";
import type {
  EffortLevel,
  GrowthActionType,
} from "@/types/schemas/growthActions";
import { clamp, KEY_PAGE_BUSINESS } from "./auditFindings";

const SMALL_SAMPLE_ANSWERS = 10;

type ContentRow = Awaited<
  ReturnType<typeof GrowthActionImportRepository.listContentFindings>
>[number];
type ItemRow = Awaited<
  ReturnType<typeof ContentRepository.listForRules>
>[number];

/** Rates are 0..1; null means unknown, never 0. */
export type PromptVisibility = {
  answers: number;
  own: number | null;
  leader: { domain: string; rate: number } | null;
};

const RULES: Record<
  ContentRecommendationType,
  {
    type: GrowthActionType;
    effort: EffortLevel;
    /** Used when the row has no prompt topic. */
    theme: string;
    title: (subject: string) => string;
    steps: string;
  }
> = {
  write: {
    type: "content",
    effort: "large",
    theme: "Other",
    title: (subject) => `Write an article for "${subject}"`,
    steps:
      "1. Create an article for this prompt in Content.\n2. Answer the prompt in the first paragraph, then add the details only your company can give.\n3. Review the draft and publish it on your site.\n4. Save the published URL in Content.",
  },
  publish: {
    type: "content",
    effort: "small",
    theme: "Other",
    title: (subject) => `Publish "${subject}"`,
    steps:
      "1. Read the finished article once more in Content.\n2. Publish it on your site.\n3. Save the published URL in Content.",
  },
  optimize: {
    type: "optimize",
    effort: "medium",
    theme: "Page improvements",
    title: (subject) => `Improve "${subject}"`,
    steps:
      "1. Compare the page with the pages AI answers cite for its prompt.\n2. Add the missing facts, examples and direct answers.\n3. Publish the new version at the same URL.",
  },
  index: {
    type: "indexing",
    effort: "small",
    theme: "Indexing",
    title: (subject) => `Request indexing for "${subject}"`,
    steps:
      "1. Check that the page opens without a login and is not blocked by robots.txt or a noindex tag.\n2. Request indexing for it in Content.\n3. Check the index state again after a few days.",
  },
  sponsor: {
    type: "other",
    effort: "small",
    theme: "Other",
    title: (subject) => `Review ad coverage for "${subject}"`,
    steps:
      "1. Open the prompt and read its collected answers.\n2. Check in later runs whether advertisers appear.\n3. Dismiss this action if ads do not matter for this topic.",
  },
};

const REASONS: Record<string, string> = {
  brand_absent: "Your brand does not appear in AI answers to this prompt.",
  no_content: "None of your articles targets this prompt yet.",
  brand_gap:
    "Brand analysis found that AI answers to this prompt recommend competitors instead of you.",
  ready_not_published: "This article is ready but not published yet.",
  not_indexed: "Search Console reports this page as not indexed.",
  not_submitted: "This page has not been submitted for indexing yet.",
  no_citations_4_weeks:
    "This page was published over four weeks ago and no AI answer cites it yet.",
  no_ads_collected_engine:
    "Ads were collected for this prompt and none were shown. This is for information only.",
};

export const isLive = (status: ItemRow["status"] | null) =>
  status === "published" || status === "tracked";

const pageUrlOf = (row: ContentRow) => row.itemPublicationUrl ?? row.url;

export const contentSourceKey = (row: ContentRow) => `content:${row.dedupeKey}`;

type StateInput = {
  items: ItemRow[];
  storedSource: (sourceKey: string) => StoredSource | undefined;
};

function isOptimizeResolved(row: ContentRow, input: StateInput) {
  return (
    input.storedSource(contentSourceKey(row))?.state === "resolved" ||
    input.items.some(
      (item) =>
        item.revisesItemId !== null &&
        item.revisesItemId === row.contentItemId &&
        isLive(item.status),
    )
  );
}

/** Pages whose citations decide whether a closed optimize row is resolved. */
export function optimizeUrlsToCheck(rows: ContentRow[], input: StateInput) {
  const urls = rows.flatMap((row) => {
    const url = pageUrlOf(row);
    return url &&
      row.type === "optimize" &&
      row.status === "done" &&
      !row.closedByUser &&
      !isOptimizeResolved(row, input)
      ? [url]
      : [];
  });
  return [...new Set(urls)];
}

type ContentInput = StateInput & {
  projectId: string;
  rows: ContentRow[];
  actions: StoredAction[];
  /** The stored action's key for a known source key, so keys stay sticky. */
  dedupeKeyOf: (sourceKey: string) => string | undefined;
  /** `actionUrlKey` after redirects and canonicals. */
  urlKeyOf: (url: string) => string | null;
  /** `actionUrlKey` of every key page. */
  keyPageKeys: Set<string>;
  /** 1 to 5. */
  priorityOf: (promptId: string) => number | null;
  visibilityOf: (promptId: string) => PromptVisibility;
  /** The engines behind `visibilityOf`'s own answers; null without any. */
  enginesOf: (promptId: string) => string | null;
  /** Citations per url of `optimizeUrlsToCheck`. */
  citations: Map<string, number>;
  window: { from: string; to: string };
};

function stateOf(
  row: ContentRow,
  input: ContentInput,
): Pick<CandidateSource, "state" | "closedAs"> {
  if (row.status === "open") return { state: "open", closedAs: null };
  if (row.status === "dismissed") {
    return { state: "closed", closedAs: "dismissed" };
  }
  if (row.closedByUser) return { state: "closed", closedAs: "done" };
  return {
    state: isResolved(row, input) ? "resolved" : "withdrawn",
    closedAs: null,
  };
}

/** For a row that a refresh closed: is the problem gone, or just unreported? */
function isResolved(row: ContentRow, input: ContentInput): boolean {
  switch (row.type) {
    case "write":
      return input.items.some(
        (item) =>
          row.promptId !== null &&
          item.promptId === row.promptId &&
          item.revisesItemId === null &&
          isLive(item.status),
      );
    case "publish":
      return isLive(row.itemStatus);
    case "index":
      return (
        row.itemIndexState === "submitted" || row.itemIndexState === "indexed"
      );
    case "optimize":
      return (
        isOptimizeResolved(row, input) ||
        (input.citations.get(pageUrlOf(row) ?? "") ?? 0) > 0
      );
    case "sponsor":
      return false;
    default:
      return row.type satisfies never;
  }
}

/** Null when the row no longer says what it is about. */
function computeKey(row: ContentRow, input: ContentInput): string | null {
  const { promptId, contentItemId: itemId } = row;
  if (row.type === "write") {
    return promptId && actionKeyContentPrompt(promptId);
  }
  if (row.type === "sponsor") return promptId && actionKeySponsor(promptId);
  if (!itemId) return null;
  if (row.type === "publish") {
    const owner = input.actions.find((a) => a.contentItemId === itemId);
    if (owner) return owner.dedupeKey;
    const promptKey = promptId && actionKeyContentPrompt(promptId);
    // A revision or a second article must not reopen the first one's action.
    const isLaterItem =
      input.items.some((i) => i.id === itemId && i.revisesItemId !== null) ||
      input.actions.some((a) => a.dedupeKey === promptKey && a.contentItemId);
    return promptKey && !isLaterItem ? promptKey : actionKeyContentItem(itemId);
  }
  const url = pageUrlOf(row);
  const urlKey = url ? input.urlKeyOf(url) : null;
  return row.type === "optimize"
    ? actionKeyOptimize(urlKey, itemId)
    : actionKeyIndexing(urlKey, itemId);
}

/** The unpublished article or revision that already works on a row. */
function unpublishedItemId(row: ContentRow, items: ItemRow[]) {
  const { type, promptId, contentItemId: itemId } = row;
  const worksOnRow = (item: ItemRow) => {
    if (type === "publish") return item.id === itemId;
    if (type === "optimize") {
      return itemId !== null && item.revisesItemId === itemId;
    }
    return (
      type === "write" &&
      promptId !== null &&
      item.promptId === promptId &&
      item.revisesItemId === null
    );
  };
  return sortBy(
    items.filter((item) => !isLive(item.status) && worksOnRow(item)),
    (item) => item.id,
  ).at(0)?.id;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

function visibilityEvidence(
  promptId: string,
  sourceKey: string,
  visibility: PromptVisibility,
  input: ContentInput,
): CandidateEvidence {
  const { own, leader, answers } = visibility;
  return {
    evidenceKey: `visibility:${promptId}`,
    sourceKey,
    position: 1,
    kind: "metric",
    label: "AI visibility for this prompt",
    valueText:
      own === null
        ? null
        : `Your brand ${percent(own)}` +
          (leader ? `, ${leader.domain} ${percent(leader.rate)}` : ""),
    provenance: own === null ? "missing" : "measured",
    fromDate: input.window.from,
    observedAt: `${input.window.to}T00:00:00.000Z`,
    sampleSize: own === null ? null : answers,
    engines: input.enginesOf(promptId),
    href: `/p/${input.projectId}/ai-visibility/prompts/${promptId}`,
  };
}

function targetsOf(row: ContentRow, url: string | null): CandidateTarget[] {
  const targets: CandidateTarget[] = [];
  if (row.promptId && row.promptText) {
    targets.push({
      kind: "prompt",
      targetKey: `prompt:${row.promptId}`,
      label: row.promptText,
      promptId: row.promptId,
      url: null,
      keyword: null,
    });
  }
  if (url) {
    targets.push({
      kind: "page",
      targetKey: actionUrlKey(url) ?? url,
      label: url,
      promptId: null,
      url,
      keyword: null,
    });
  }
  return targets;
}

function candidateOf(
  row: ContentRow,
  input: ContentInput,
): ActionCandidate | null {
  const sourceKey = contentSourceKey(row);
  const dedupeKey = input.dedupeKeyOf(sourceKey) ?? computeKey(row, input);
  if (!dedupeKey) return null;

  const rule = RULES[row.type];
  const { promptId } = row;
  const url = pageUrlOf(row);
  const subject =
    row.type === "write" || row.type === "sponsor"
      ? row.promptText
      : row.itemTitle;
  // With its prompt deleted, the row keeps the label it was imported with.
  const label = subject
    ? rule.title(subject).slice(0, 300)
    : (input.storedSource(sourceKey)?.label ?? rule.title("a deleted prompt"));
  const reason = REASONS[row.reasonKey] ?? "Recommended from your latest data.";

  const priority = promptId ? input.priorityOf(promptId) : null;
  const demand = priority === null ? null : clamp(priority / 5);
  const visibility = promptId ? input.visibilityOf(promptId) : null;
  const promptGap =
    visibility?.leader && visibility.own !== null
      ? clamp(visibility.leader.rate - visibility.own)
      : null;
  const onKeyPage =
    url !== null && input.keyPageKeys.has(actionUrlKey(url) ?? url);
  const business = onKeyPage
    ? Math.max(demand ?? 0, KEY_PAGE_BUSINESS)
    : demand;

  return {
    dedupeKey,
    type: rule.type,
    theme: (row.promptTopic || rule.theme).slice(0, 80),
    title: label.slice(0, 200),
    reason,
    steps: rule.steps,
    effort: rule.effort,
    factors: {
      demand,
      gap: row.type === "index" ? 1 : row.type === "sponsor" ? null : promptGap,
      business,
    },
    smallSample:
      visibility !== null && visibility.answers < SMALL_SAMPLE_ANSWERS,
    contentItemId: unpublishedItemId(row, input.items),
    sources: [
      {
        sourceKey,
        kind: "content_recommendation",
        ...stateOf(row, input),
        label,
        seenAt: row.updatedAt,
        contentRecommendationId: row.id,
        schemaRecommendationId: null,
        auditId: null,
        issueType: null,
        citedPageId: null,
      },
    ],
    targets: targetsOf(row, url),
    evidence: [
      {
        evidenceKey: `finding:${sourceKey}`,
        sourceKey,
        position: 0,
        kind: "finding",
        label,
        valueText: reason,
        provenance: "measured",
        fromDate: null,
        observedAt: row.updatedAt,
        sampleSize: null,
        engines: null,
        href: `/p/${input.projectId}/content`,
      },
      ...(promptId && visibility
        ? [visibilityEvidence(promptId, sourceKey, visibility, input)]
        : []),
    ],
  };
}

export function contentCandidates(input: ContentInput): ActionCandidate[] {
  return input.rows.flatMap((row) => candidateOf(row, input) ?? []);
}
