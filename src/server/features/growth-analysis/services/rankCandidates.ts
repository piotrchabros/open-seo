// Rank tracking: pages whose tracked keywords lost positions since a week ago.
import { groupBy, sortBy } from "remeda";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { toRankTrackingTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";
import {
  clamp,
  KEY_PAGE_BUSINESS,
} from "@/server/features/growth-actions/services/auditFindings";
import { actionKeyOptimize } from "@/shared/action-keys";
import { bareDomain } from "@/shared/rank-tracking";
import type { ActionCandidate } from "@/server/features/growth-actions/types";
import {
  ANALYSIS_WINDOW_DAYS,
  DAY_MS,
  signalCandidate,
  type CollectContext,
  type Collected,
} from "./signalCandidate";
import { loadPageKeys } from "./pageKeys";

const MAX_CANDIDATES = 25;
const MAX_EVIDENCE = 5;
const COMPARE_DAYS = 7;
const MIN_DROP = 5;
const SOURCE_PREFIX = "signal:rank-drop:";
const STEPS =
  "1. Open the page and compare it with the pages that now rank above it for these keywords.\n2. Update the content, title and headings to match what searchers want.\n3. Check that the page still loads, is indexed and is linked from your site.\n4. Look at the rankings again after the next tracker run.";

type Drop = {
  keyword: string;
  before: number;
  after: number;
  url: string;
  configId: string;
  checkedAt: string;
  previousAt: string;
};

/** Rank tracker timestamps are UTC, in SQLite without a zone suffix. */
const toIso = (stamp: string) =>
  new Date(
    /[zZ]|[+-]\d\d:?\d\d$/.test(stamp) ? stamp : `${stamp.replace(" ", "T")}Z`,
  ).toISOString();

type Snapshot = {
  trackingKeywordId: string;
  keyword: string;
  position: number | null;
  url: string | null;
  checkedAt: string;
};

/** The best position of each keyword over its devices; not found = depth + 1. */
function bestByKeyword(rows: Snapshot[], serpDepth: number) {
  const best = new Map<
    string,
    { keyword: string; position: number; url: string | null }
  >();
  for (const row of rows) {
    const position = row.position ?? serpDepth + 1;
    const seen = best.get(row.trackingKeywordId);
    if (seen && seen.position <= position) continue;
    best.set(row.trackingKeywordId, {
      keyword: row.keyword,
      position,
      url: row.url,
    });
  }
  return best;
}

const input = (
  status: Collected["input"]["status"],
  rowCount: number | null = null,
  fromDate: string | null = null,
  toDate: string | null = null,
) => ({ source: "rank_tracking" as const, status, rowCount, fromDate, toDate });
const nothing = (status: "missing" | "empty"): Collected => ({
  input: input(status),
  candidates: [],
  reported: [],
  judged: [],
});

export async function readRankTracking(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const project = await ProjectRepository.getProjectById(projectId);
  const domain = bareDomain(project?.domain ?? "");
  const configs = (
    await RankTrackingRepository.getConfigsForProject(projectId)
  ).filter((config) => config.domain === domain);
  if (configs.length === 0) return nothing("missing");

  const oldest = toRankTrackingTimestamp(
    new Date(Date.parse(ctx.now) - ANALYSIS_WINDOW_DAYS * DAY_MS),
  );
  const drops: Drop[] = [];
  let compared = 0;
  let fromAt = "";
  let toAt = "";
  for (const config of configs) {
    const latest = await RankTrackingRepository.getLatestSnapshotsForKeywords(
      config.id,
    );
    const checkedAt = latest.reduce(
      (max, row) => (row.checkedAt > max ? row.checkedAt : max),
      "",
    );
    if (!checkedAt || checkedAt < oldest) continue;
    const cutoff = toRankTrackingTimestamp(
      new Date(Date.parse(toIso(checkedAt)) - COMPARE_DAYS * DAY_MS),
    );
    const previous = await RankTrackingRepository.getSnapshotsBeforeDate(
      config.id,
      cutoff,
    );
    const before = bestByKeyword(previous, config.serpDepth);
    const after = bestByKeyword(latest, config.serpDepth);
    const previousAt = previous.reduce(
      (max, row) => (row.checkedAt > max ? row.checkedAt : max),
      "",
    );
    for (const [id, now] of after) {
      const was = before.get(id);
      if (!was) continue;
      compared += 1;
      const url = now.url ?? was.url;
      if (url && now.position - was.position >= MIN_DROP) {
        drops.push({
          keyword: now.keyword,
          before: was.position,
          after: now.position,
          url,
          configId: config.id,
          checkedAt,
          previousAt,
        });
      }
    }
    if (previousAt) {
      if (!fromAt || previousAt < fromAt) fromAt = previousAt;
      if (checkedAt > toAt) toAt = checkedAt;
    }
  }
  if (compared === 0) return nothing("empty");

  const { keyPageKeys, urlKeyOf } = await loadPageKeys(projectId);
  const pages = groupBy(
    drops.flatMap((drop) => {
      const urlKey = urlKeyOf(drop.url);
      return urlKey ? [{ urlKey, drop }] : [];
    }),
    (row) => row.urlKey,
  );
  const candidates: ActionCandidate[] = [];
  const reported: string[] = [];
  for (const [urlKey, rows] of sortBy(
    Object.entries(pages),
    ([, group]) =>
      -Math.max(
        ...group.map(({ drop }) => (drop.after - drop.before) / drop.after),
      ),
  )) {
    const sourceKey = `${SOURCE_PREFIX}${urlKey}` as const;
    reported.push(sourceKey);
    if (candidates.length >= MAX_CANDIDATES) continue;
    const worst = sortBy(rows, ({ drop }) => drop.before - drop.after).map(
      ({ drop }) => drop,
    );
    const top = worst[0];
    const keywords = worst.length;
    const title = `Rankings dropped for ${urlKey}`.slice(0, 200);
    candidates.push(
      signalCandidate({
        sourceKey,
        seenAt: toIso(top.checkedAt),
        label: title,
        action: {
          dedupeKey: actionKeyOptimize(urlKey, ""),
          type: "optimize",
          theme: "Page improvements",
          title,
          reason: `${keywords} tracked ${keywords === 1 ? "keyword" : "keywords"} lost ${MIN_DROP} or more positions on this page since a week earlier. The biggest drop is "${top.keyword}", from position ${top.before} to ${top.after}.`,
          steps: STEPS,
          effort: "medium",
          factors: {
            demand: null,
            gap: clamp((top.after - top.before) / top.after),
            business: keyPageKeys.has(urlKey) ? KEY_PAGE_BUSINESS : null,
          },
          smallSample: false,
          targets: [
            {
              kind: "page",
              targetKey: urlKey,
              label: top.url,
              promptId: null,
              url: top.url,
              keyword: null,
            },
          ],
        },
        evidence: worst.slice(0, MAX_EVIDENCE).map((drop) => ({
          evidenceKey: `position:${drop.keyword}`,
          kind: "metric",
          label: `Position of "${drop.keyword}"`,
          valueText: `${drop.before} to ${drop.after}`,
          provenance: "measured",
          fromDate: toIso(drop.previousAt).slice(0, 10),
          observedAt: toIso(drop.checkedAt),
          sampleSize: null,
          engines: null,
          href: `/p/${projectId}/rank-tracking/${drop.configId}`,
        })),
      }),
    );
  }
  return {
    input: input(
      "used",
      compared,
      toIso(fromAt).slice(0, 10),
      toIso(toAt).slice(0, 10),
    ),
    candidates,
    reported,
    judged: [SOURCE_PREFIX],
  };
}
