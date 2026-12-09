import { sort } from "remeda";
import {
  fetchBacklinksRows,
  fetchReferringDomains,
} from "@/server/lib/dataforseo/backlinks";
import { canonicalUrlKey } from "@/server/lib/audit/url-utils";
import { describeError } from "@/server/lib/errors";
import { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import {
  diffBacklinkState,
  hostOf,
  linkKey,
  type DomainItem,
  type LinkItem,
} from "./backlinkDiff";
import type {
  Collector,
  CollectorContext,
  CollectorResult,
  ProviderCost,
  SnapshotDraft,
} from "./types";

// Weekly backlink diff (research R4): the full referring-domain list, a
// capped sample of live links (20 per domain, 20,000 per run), uncapped links
// for watched and important domains, and the links the provider reports
// lost since the previous run. A stored link that only left the sample is
// not lost.

const PAGE = 1000;
const MAX_DOMAINS = 20_000;
const MAX_LINK_ROWS = 20_000;
const LINKS_PER_DOMAIN = 20;
/** Marked domains fetched in full per run, to bound one run's cost. */
export const MAX_MARKED_DOMAINS = 50;
/** Links fetched per marked domain. */
export const MARKED_DOMAIN_LINKS = PAGE * 5;

async function pageAll<T>(
  fetch: (offset: number) => Promise<{
    data: { items: T[]; totalCount: number | null };
    billing: ProviderCost;
  }>,
  max: number,
  costs: ProviderCost[],
) {
  const items: T[] = [];
  let total: number | null = null;
  for (let offset = 0; offset < max; offset += PAGE) {
    const res = await fetch(offset);
    costs.push(res.billing);
    items.push(...res.data.items);
    total = res.data.totalCount;
    if (
      res.data.items.length < PAGE ||
      (total !== null && offset + PAGE >= total)
    )
      break;
  }
  return { items, complete: total !== null && items.length >= total };
}

type StoredDomain = Awaited<
  ReturnType<typeof BacklinkStateRepository.getDomains>
>[number];

/** Steps 1-4: everything the provider is asked for in one run. */
async function fetchProviderData(
  target: string,
  storedDomains: StoredDomain[],
  previousRun: string | null,
  costs: ProviderCost[],
) {
  // 1. The whole referring-domain list.
  const domainList = await pageAll<DomainItem>(
    (offset) =>
      fetchReferringDomains({
        target,
        limit: PAGE,
        offset,
        hideSpam: false,
        orderBy: ["rank,desc"],
      }),
    MAX_DOMAINS,
    costs,
  );

  // 2. Live links, dofollow first, capped per domain in code.
  const live = await pageAll<LinkItem>(
    (offset) =>
      fetchBacklinksRows({
        target,
        status: "live",
        mode: "as_is",
        limit: PAGE,
        offset,
        hideSpam: false,
        orderBy: ["dofollow,desc", "rank,desc"],
      }),
    MAX_LINK_ROWS,
    costs,
  );

  // 3. Every link from watched and important domains.
  const marked = storedDomains
    .filter((d) => d.mark === "watched" || d.mark === "important")
    .slice(0, MAX_MARKED_DOMAINS);
  const markedLinks: LinkItem[] = [];
  for (const d of marked) {
    const res = await pageAll<LinkItem>(
      (offset) =>
        fetchBacklinksRows({
          target,
          status: "live",
          mode: "as_is",
          limit: PAGE,
          offset,
          hideSpam: false,
          filters: [["domain_from", "=", d.domain]],
        }),
      MARKED_DOMAIN_LINKS,
      costs,
    );
    markedLinks.push(...res.items);
  }

  // 4. Links the provider itself reports lost since the previous run.
  const providerLost: LinkItem[] = [];
  if (previousRun) {
    // The provider has no lost-date filter. A link lost since the previous
    // run was last seen not long before it, and the diff only marks links
    // still stored as live, so the 30-day margin is harmless.
    const since = new Date(new Date(previousRun).getTime() - 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const res = await pageAll<LinkItem>(
      (offset) =>
        fetchBacklinksRows({
          target,
          status: "lost",
          mode: "as_is",
          limit: PAGE,
          offset,
          hideSpam: false,
          orderBy: ["last_seen,desc"],
          filters: [["last_seen", ">=", `${since} 00:00:00 +00:00`]],
        }),
      PAGE * 5,
      costs,
    );
    providerLost.push(...res.items);
  }

  return { domainList, live, marked, markedLinks, providerLost };
}

/** Marked domains uncapped, others 20 per domain, money pages first. */
function pickSample(
  ctx: CollectorContext,
  live: LinkItem[],
  markedLinks: LinkItem[],
  markedHosts: Set<string>,
) {
  const moneyKeys = new Set(
    ctx.assets.flatMap((a) => (a.isMoneyPage && a.urlKey ? [a.urlKey] : [])),
  );
  const ordered = sort(live, (a, b) => {
    const am = moneyKeys.has(canonicalUrlKey(a.url_to ?? "")) ? 0 : 1;
    const bm = moneyKeys.has(canonicalUrlKey(b.url_to ?? "")) ? 0 : 1;
    return am - bm;
  });
  const perDomain = new Map<string, number>();
  const sample = new Map<string, LinkItem>();
  for (const item of [...markedLinks, ...ordered]) {
    if (!item.url_from || !item.url_to) continue;
    const host = (item.domain_from ?? hostOf(item.url_from)).replace(
      /^www\./,
      "",
    );
    const key = linkKey(item.url_from, item.url_to);
    if (sample.has(key)) continue;
    const n = perDomain.get(host) ?? 0;
    if (!markedHosts.has(host) && n >= LINKS_PER_DOMAIN) continue;
    perDomain.set(host, n + 1);
    sample.set(key, item);
  }
  return sample;
}

export const collectBacklinks: Collector = async (ctx) => {
  const target = ctx.domain?.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!target) {
    return {
      snapshots: [],
      quality: "failed",
      costs: [],
      errorMessage: "The project has no domain.",
    };
  }
  const costs: ProviderCost[] = [];
  try {
    return await collect(ctx, target, costs);
  } catch (error) {
    // Paid calls already made are billed even when the run fails, and the
    // step does not retry them.
    return {
      snapshots: [],
      quality: "failed",
      costs,
      errorMessage: describeError(error),
    };
  }
};

async function collect(
  ctx: CollectorContext,
  target: string,
  costs: ProviderCost[],
): Promise<CollectorResult> {
  const [storedDomains, storedLinks, rules, schedule] = await Promise.all([
    BacklinkStateRepository.getDomains(ctx.projectId),
    BacklinkStateRepository.getLinks(ctx.projectId),
    MonitoringRepository.getRules(ctx.projectId),
    MonitoringRepository.getSchedule(ctx.projectId, "backlinks"),
  ]);
  const baseline =
    !schedule?.baselineRunId && !storedDomains.some((d) => d.firstSeenRunId);

  const { domainList, live, marked, markedLinks, providerLost } =
    await fetchProviderData(
      target,
      storedDomains,
      baseline ? null : (schedule?.lastSuccessAt ?? null),
      costs,
    );
  const capHit = !live.complete;
  const sample = pickSample(
    ctx,
    live.items,
    markedLinks,
    new Set(marked.map((d) => d.domain)),
  );

  // 5. Diff against the stored state.
  const { state, newSpam, referringDomains } = diffBacklinkState({
    projectId: ctx.projectId,
    runId: ctx.runId,
    baseline,
    storedDomains,
    storedLinks,
    rules,
    domainList,
    sample,
    providerLost,
    previousRunAt: baseline ? null : (schedule?.lastSuccessAt ?? null),
  });
  await BacklinkStateRepository.deleteRunChanges(ctx.projectId, ctx.runId);
  await BacklinkStateRepository.saveRunState(state);

  // 6. Measurements.
  const quality = domainList.complete && !capHit ? "complete" : "partial";
  const project = {
    scopeType: "project" as const,
    scopeKey: "project",
    assetId: null,
    textValue: null,
    previousValue: null,
    sampleSize: null,
    periodStart: null,
    periodEnd: null,
    source: "dataforseo_backlinks" as const,
  };
  const liveLinks = [...sample.values()];
  const snapshots: SnapshotDraft[] = [
    {
      ...project,
      metric: "referring_domains",
      value: referringDomains,
      dataQuality: domainList.complete ? "complete" : "partial",
    },
    {
      ...project,
      metric: "backlinks_live_in_sample",
      value: liveLinks.length,
      dataQuality: capHit ? "partial" : "complete",
    },
    {
      ...project,
      metric: "new_spam_links",
      value: newSpam,
      dataQuality: "complete",
    },
  ];
  for (const asset of ctx.assets) {
    if (asset.type !== "page" || !asset.urlKey) continue;
    const toPage = liveLinks.filter(
      (l) => canonicalUrlKey(l.url_to ?? "") === asset.urlKey,
    );
    const base = {
      ...project,
      scopeType: "page" as const,
      scopeKey: asset.id,
      assetId: asset.id,
      dataQuality: capHit ? ("partial" as const) : ("complete" as const),
    };
    snapshots.push(
      { ...base, metric: "page_links", value: toPage.length },
      {
        ...base,
        metric: "page_dofollow_links",
        value: toPage.filter((l) => l.dofollow).length,
      },
    );
  }
  return { snapshots, quality, costs };
}
