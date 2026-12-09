import type { z } from "zod";
import type {
  backlinksItemSchema,
  referringDomainItemSchema,
} from "@/server/lib/dataforseo/backlinks";
import { SPAM_SCORE_THRESHOLD } from "@/shared/monitoring/rules";
import type { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";
import type { MonitoringRepository } from "../repositories/MonitoringRepository";

// Compares one backlink run with the stored state and returns the rows to
// write plus the change log. On the baseline run the state is written but no
// change is logged.

export type LinkItem = z.infer<typeof backlinksItemSchema>;
export type DomainItem = z.infer<typeof referringDomainItemSchema>;
type RunState = Parameters<typeof BacklinkStateRepository.saveRunState>[0];
type StoredDomain = Awaited<
  ReturnType<typeof BacklinkStateRepository.getDomains>
>[number];
type StoredLink = Awaited<
  ReturnType<typeof BacklinkStateRepository.getLinks>
>[number];
type Rule = Awaited<ReturnType<typeof MonitoringRepository.getRules>>[number];

export const linkKey = (source: string, target: string) =>
  `${source}\n${target}`;
export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

type DiffInput = {
  projectId: string;
  runId: string;
  baseline: boolean;
  storedDomains: StoredDomain[];
  storedLinks: StoredLink[];
  rules: Rule[];
  domainList: { items: DomainItem[]; complete: boolean };
  sample: Map<string, LinkItem>;
  providerLost: LinkItem[];
  /** The previous successful run's start, null on the baseline. */
  previousRunAt: string | null;
};

const DAY_MS = 86_400_000;

/**
 * Whether the provider found a link after the previous run. A link that only
 * entered the sample, for example once its domain was marked and all its
 * links fetched, existed before and is not new. The margin covers the lag
 * between the provider's crawl and its index.
 */
function foundSince(item: LinkItem, previousRunAt: string | null) {
  if (!previousRunAt || !item.first_seen) return true;
  // Provider timestamps look like "2026-10-28 22:52:33 +00:00".
  const found = Date.parse(
    item.first_seen.replace(" ", "T").replace(" +00:00", "Z"),
  );
  return Number.isNaN(found) || found > Date.parse(previousRunAt) - 7 * DAY_MS;
}

/** Accumulates the rows to write; `change` is a no-op on the baseline. */
function createState(input: DiffInput) {
  const now = new Date().toISOString();
  const state: RunState = {
    domainInserts: [],
    domainUpdates: [],
    linkInserts: [],
    linkUpdates: [],
    changes: [],
  };
  const change = (
    kind: RunState["changes"][number]["kind"],
    domainId: string | null,
    backlinkId: string | null,
    oldValue: string | null = null,
    newValue: string | null = null,
  ) => {
    if (input.baseline) return;
    state.changes.push({
      id: crypto.randomUUID(),
      projectId: input.projectId,
      runId: input.runId,
      kind,
      domainId,
      backlinkId,
      oldValue,
      newValue,
      detectedAt: now,
    });
  };
  return { state, change };
}

type Acc = ReturnType<typeof createState>;

function diffDomains(input: DiffInput, { state, change }: Acc) {
  const { projectId, runId } = input;
  const domainsByName = new Map(input.storedDomains.map((d) => [d.domain, d]));
  const domainIds = new Map<string, string>();
  const seenDomains = new Set<string>();
  for (const item of input.domainList.items) {
    const name = item.domain?.replace(/^www\./, "").toLowerCase();
    if (!name || seenDomains.has(name)) continue;
    seenDomains.add(name);
    const stored = domainsByName.get(name);
    const values = {
      rank: item.rank ?? null,
      backlinksCount: item.backlinks ?? 0,
      spamScore: item.backlinks_spam_score ?? null,
      providerFirstSeen: item.first_seen ?? null,
      lastSeenRunId: runId,
      lostRunId: null,
    };
    if (!stored) {
      const id = crypto.randomUUID();
      domainIds.set(name, id);
      state.domainInserts.push({
        id,
        projectId,
        domain: name,
        firstSeenRunId: runId,
        ...values,
      });
      change("new_domain", id, null, null, name);
      continue;
    }
    domainIds.set(name, stored.id);
    state.domainUpdates.push({
      id: stored.id,
      patch: { ...values, firstSeenRunId: stored.firstSeenRunId ?? runId },
    });
    if (!stored.firstSeenRunId || stored.lostRunId) {
      change("new_domain", stored.id, null, null, name);
    }
  }

  // A domain is lost only when the full list came back without it.
  const lostDomainIds = new Set<string>();
  if (input.domainList.complete) {
    for (const d of input.storedDomains) {
      if (!d.firstSeenRunId || d.lostRunId || seenDomains.has(d.domain))
        continue;
      lostDomainIds.add(d.id);
      state.domainUpdates.push({ id: d.id, patch: { lostRunId: runId } });
      change("lost_domain", d.id, null, d.domain, null);
    }
  }

  // The domain list groups subdomains under their listed domain, so a link
  // from blog.example.com belongs to example.com. A row of its own would read
  // as a lost domain on the next run, when the list again omits it.
  const listedDomainOf = (host: string) => {
    for (let name = host; name.includes("."); ) {
      if (seenDomains.has(name)) return name;
      name = name.slice(name.indexOf(".") + 1);
    }
    return host;
  };

  /** The domain row for a link, created when the domain list missed it. */
  const domainIdFor = (item: LinkItem) => {
    const name = listedDomainOf(
      (item.domain_from ?? hostOf(item.url_from ?? ""))
        .replace(/^www\./, "")
        .toLowerCase(),
    );
    let id = domainIds.get(name) ?? domainsByName.get(name)?.id;
    if (!id && name) {
      id = crypto.randomUUID();
      domainIds.set(name, id);
      state.domainInserts.push({
        id,
        projectId,
        domain: name,
        firstSeenRunId: runId,
        lastSeenRunId: runId,
      });
    }
    return id ?? null;
  };

  return { seenDomains, lostDomainIds, domainIdFor };
}

function diffLinks(
  input: DiffInput,
  { state, change }: Acc,
  domains: ReturnType<typeof diffDomains>,
) {
  const { projectId, runId, baseline, sample } = input;
  const linksByKey = new Map(
    input.storedLinks.map((l) => [linkKey(l.sourceUrl, l.targetUrl), l]),
  );
  let newSpam = 0;
  for (const [key, item] of sample) {
    const stored = linksByKey.get(key);
    const dofollow = item.dofollow ?? false;
    const spam = item.backlink_spam_score ?? null;
    if (!stored) {
      const domainId = domains.domainIdFor(item);
      if (!domainId || !item.url_from || !item.url_to) continue;
      const id = crypto.randomUUID();
      state.linkInserts.push({
        id,
        projectId,
        domainId,
        sourceUrl: item.url_from,
        targetUrl: item.url_to,
        anchor: item.anchor ?? null,
        dofollow,
        isBroken: item.is_broken ?? false,
        spamScore: spam,
        providerFirstSeen: item.first_seen ?? null,
        providerLastSeen: item.last_seen ?? null,
        firstSeenRunId: runId,
        lastSeenRunId: runId,
      });
      if (!foundSince(item, input.previousRunAt)) continue;
      change("new_link", domainId, id, null, item.url_from);
      if (!baseline && spam !== null && spam >= SPAM_SCORE_THRESHOLD) newSpam++;
      continue;
    }
    if ((stored.anchor ?? "") !== (item.anchor ?? "")) {
      change(
        "anchor_changed",
        stored.domainId,
        stored.id,
        stored.anchor,
        item.anchor ?? null,
      );
    }
    if (stored.dofollow !== dofollow) {
      change(
        "follow_changed",
        stored.domainId,
        stored.id,
        stored.dofollow ? "dofollow" : "nofollow",
        dofollow ? "dofollow" : "nofollow",
      );
    }
    if (!stored.isBroken && item.is_broken) {
      change("broken", stored.domainId, stored.id, null, item.url_to ?? null);
    }
    state.linkUpdates.push({
      id: stored.id,
      patch: {
        anchor: item.anchor ?? null,
        dofollow,
        isBroken: item.is_broken ?? false,
        spamScore: spam,
        providerLastSeen: item.last_seen ?? null,
        lastSeenRunId: runId,
        lostRunId: null,
        inSample: true,
      },
    });
  }

  // Lost: reported lost by the provider, or the whole domain is gone. A link
  // that only left the sample is not lost.
  const lostKeys = new Set(
    input.providerLost.flatMap((i) =>
      i.url_from && i.url_to ? [linkKey(i.url_from, i.url_to)] : [],
    ),
  );
  for (const [key, stored] of linksByKey) {
    if (stored.lostRunId || sample.has(key)) continue;
    if (lostKeys.has(key) || domains.lostDomainIds.has(stored.domainId)) {
      state.linkUpdates.push({ id: stored.id, patch: { lostRunId: runId } });
      change("lost_link", stored.domainId, stored.id, stored.sourceUrl, null);
    } else if (stored.inSample) {
      state.linkUpdates.push({ id: stored.id, patch: { inSample: false } });
    }
  }
  return newSpam;
}

export function diffBacklinkState(input: DiffInput) {
  const acc = createState(input);
  const domains = diffDomains(input, acc);
  const newSpam = diffLinks(input, acc, domains);
  const spamRule = input.rules.find(
    (r) => r.kind === "backlink_spam_spike" && r.enabled,
  );
  if (spamRule && newSpam >= spamRule.thresholdValue) {
    acc.change("spam_spike", null, null, null, String(newSpam));
  }
  return {
    state: acc.state,
    newSpam,
    referringDomains: domains.seenDomains.size,
  };
}
