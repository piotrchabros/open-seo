import { sortBy, unique } from "remeda";
import { aiMentionSpans } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import type {
  StoredKeyword,
  StoredPage,
  StoredSource,
  StoredTopic,
} from "@/server/features/content-plan/types";
import type { KeywordIntent } from "@/types/keywords";
import type { KeywordSetAsideReason } from "@/types/schemas/contentPlan";

const MAX_KEYWORDS = 2000;
const MIN_JACCARD = 0.6;

const STOPWORDS = new Set(
  (
    "a an and are as at be best by for from how in is it of on or the to vs what when where which who why with " +
    "do does can my your i you we de la le les el los las un una une des du et en y o a al del para por con " +
    "der die das und ein eine mit von zu im fur ist wie was il lo gli di da che per e un uno na w z i nie jak co czy " +
    "do os um uma dos das que em com para no na nos nas"
  ).split(" "),
);

type TopicById = ReadonlyMap<
  string,
  Pick<StoredTopic, "status" | "pinned" | "editedByUser" | "mergedIntoTopicId">
>;

/** Lower-cased word stems (first 5 characters, no function words). */
export function keywordStems(text: string): string[] {
  const words = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return unique(
    (words ?? []).filter((w) => !STOPWORDS.has(w)).map((w) => w.slice(0, 5)),
  );
}

/** A decided topic keeps its row; a build only adds keywords to it. */
export function isDecidedTopic(
  topic: Pick<StoredTopic, "status" | "pinned" | "editedByUser">,
): boolean {
  return topic.status !== "active" || topic.pinned || topic.editedByUser;
}

/** Whether a build may place this keyword. */
export function isGroupable(
  keyword: Pick<StoredKeyword, "setAsideReason" | "placement" | "topicId">,
  topicById: TopicById,
): boolean {
  if (keyword.setAsideReason !== null || keyword.placement !== "rule") {
    return false;
  }
  const topic = keyword.topicId ? topicById.get(keyword.topicId) : undefined;
  return !topic || !isDecidedTopic(topic);
}

/** Only a user sets a keyword aside with the reason "user". */
type RuleReason = Exclude<KeywordSetAsideReason, "user">;

export function findSetAside({
  keywords,
  sourcesByKeyword,
  topicById,
  ownBrandNames,
  competitorBrandNames,
  vocabulary,
}: {
  keywords: StoredKeyword[];
  sourcesByKeyword: ReadonlyMap<string, Pick<StoredSource, "source">[]>;
  topicById: TopicById;
  ownBrandNames: string[];
  competitorBrandNames: string[];
  /** Stems of the offer; empty sets nothing aside as off-offer. */
  vocabulary: ReadonlySet<string>;
}): { keywordId: string; reason: RuleReason }[] {
  const result: { keywordId: string; reason: RuleReason }[] = [];
  for (const k of keywords) {
    if (!isGroupable(k, topicById)) continue;
    const sources = sourcesByKeyword.get(k.id) ?? [];
    let reason: RuleReason | null = null;
    if (aiMentionSpans(k.keyword, ownBrandNames).length > 0) {
      reason = "own_brand";
    } else if (aiMentionSpans(k.keyword, competitorBrandNames).length > 0) {
      reason = "competitor_brand";
    } else if (
      vocabulary.size > 0 &&
      sources.length > 0 &&
      sources.every((s) => s.source === "competitor") &&
      !keywordStems(k.keyword).some((s) => vocabulary.has(s))
    ) {
      reason = "off_offer";
    }
    if (reason) result.push({ keywordId: k.id, reason });
  }
  return result;
}

// Transactional and commercial intent share a class; unknown fits any class.
function intentClass(intent: KeywordIntent): string | null {
  if (intent === "unknown") return null;
  return intent === "transactional" ? "commercial" : intent;
}

type Group = {
  topicId: string;
  stems: Set<string>;
  intentClass: string | null;
  page: string | null;
};

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const s of a) if (b.has(s)) shared++;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** The fields grouping reads from a keyword. */
export type GroupableKeyword = Pick<
  StoredKeyword,
  | "id"
  | "keyword"
  | "topicId"
  | "isMain"
  | "placement"
  | "setAsideReason"
  | "searchVolume"
  | "searchImpressions"
  | "intent"
>;

/** The own page with the most impressions per keyword id. */
export function bestPages(pages: StoredPage[]): Map<string, string> {
  return new Map(
    sortBy(
      pages.filter((p) => p.impressions > 0),
      (p) => p.impressions,
      [(p) => p.urlKey, "desc"],
    ).map((p) => [p.keywordId, p.urlKey]),
  );
}

/**
 * Places keywords a build may move. Topics that already hold kept keywords
 * (user or model placed, or decided) act as fixed groups first, shaped by the
 * topic's main keyword even when a rule placed it; the rest join the first
 * compatible group or open one, reusing their previous undecided topic id so
 * topics do not churn. Only keywords whose topic changes get a placement.
 */
export function groupByRules({
  topics,
  keywords,
  bestPageOf,
  newId,
}: {
  topics: StoredTopic[];
  keywords: GroupableKeyword[];
  bestPageOf: (keywordId: string) => string | null;
  newId: () => string;
}): {
  newTopics: { id: string; name: string }[];
  placements: { keywordId: string; topicId: string }[];
} {
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const ordered = sortBy(
    keywords,
    [(k) => k.searchVolume ?? -1, "desc"],
    [(k) => k.searchImpressions ?? -1, "desc"],
    (k) => k.keyword,
  );

  const groups: Group[] = [];
  const byStem = new Map<string, Group[]>();
  const byPage = new Map<string, Group[]>();
  const claimed = new Set<string>();
  const addGroup = (group: Group) => {
    groups.push(group);
    claimed.add(group.topicId);
    for (const stem of group.stems) {
      byStem.set(stem, [...(byStem.get(stem) ?? []), group]);
    }
    if (group.page) {
      byPage.set(group.page, [...(byPage.get(group.page) ?? []), group]);
    }
  };

  // Anchors: one group per topic with kept keywords, shaped by its main keyword.
  const kept = ordered.filter(
    (k) =>
      k.topicId &&
      k.setAsideReason === null &&
      !isGroupable(k, topicById) &&
      !topicById.get(k.topicId)?.mergedIntoTopicId,
  );
  for (const k of kept) {
    if (!k.topicId || claimed.has(k.topicId)) continue;
    const topicId = k.topicId;
    const main = ordered.find(
      (x) => x.topicId === topicId && x.isMain && x.setAsideReason === null,
    );
    const anchor = main ?? k;
    addGroup({
      topicId,
      stems: new Set(keywordStems(anchor.keyword)),
      intentClass: intentClass(anchor.intent),
      page: bestPageOf(anchor.id),
    });
  }

  const newTopics: { id: string; name: string }[] = [];
  const placements: { keywordId: string; topicId: string }[] = [];
  for (const k of ordered.filter((x) => isGroupable(x, topicById))) {
    const stems = new Set(keywordStems(k.keyword));
    const cls = intentClass(k.intent);
    const page = bestPageOf(k.id);
    const candidates = new Set([
      ...[...stems].flatMap((s) => byStem.get(s) ?? []),
      ...(page ? (byPage.get(page) ?? []) : []),
    ]);
    const match = groups.find(
      (g) =>
        candidates.has(g) &&
        (g.intentClass === null || cls === null || g.intentClass === cls) &&
        ((page !== null && g.page === page) ||
          jaccard(stems, g.stems) >= MIN_JACCARD),
    );
    if (match) {
      if (k.topicId !== match.topicId) {
        placements.push({ keywordId: k.id, topicId: match.topicId });
      }
      continue;
    }
    const previous = k.topicId ? topicById.get(k.topicId) : undefined;
    const reuse =
      k.topicId && previous && !previous.mergedIntoTopicId
        ? !claimed.has(k.topicId)
        : false;
    const topicId = reuse && k.topicId ? k.topicId : newId();
    if (!reuse) newTopics.push({ id: topicId, name: k.keyword.slice(0, 120) });
    addGroup({ topicId, stems, intentClass: cls, page });
    if (k.topicId !== topicId) placements.push({ keywordId: k.id, topicId });
  }
  return { newTopics, placements };
}

/** New keywords to store: those not stored yet, up to the 2,000 limit. */
export function selectNewKeywords(
  storedCount: number,
  storedSet: ReadonlySet<string>,
  ranked: string[],
): string[] {
  const room = Math.max(0, MAX_KEYWORDS - storedCount);
  return unique(ranked.filter((k) => !storedSet.has(k))).slice(0, room);
}
