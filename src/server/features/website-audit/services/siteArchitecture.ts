/**
 * Internal linking and cannibalization from the crawl's pages and the audit's
 * ranked keywords. Pure: the architecture part reads the rows and this builds
 * the lists, so two reads of one audit give the same groups.
 */
import { sort, sortBy } from "remeda";
import type { WebsiteAuditArchitecture } from "@/types/schemas/websiteAuditArchitecture";
import { wordStems } from "./wordStems";

type Linking = NonNullable<WebsiteAuditArchitecture["internalLinking"]>;
type Cannibalization = NonNullable<WebsiteAuditArchitecture["cannibalization"]>;
type Group = Cannibalization["groups"][number];

export type LinkedPage = {
  url: string;
  title: string | null;
  h1Text: string | null;
  canonicalUrl: string | null;
  crawlDepth: number | null;
  inboundLinkCount: number | null;
};

export type RankedRow = {
  keyword: string;
  position: number;
  searchVolume: number | null;
  url: string;
  etv: number | null;
};

// At most this many links from other pages makes a page weakly linked.
const FEW_LINKS = 2;
const LIST_ROWS = 10;
const MOST_LINKED = 5;
const MAX_GROUPS = 15;
const PAGES_PER_GROUP = 6;
const DEEP_CLICKS = 4;

/** Compares URLs as one page: no scheme, no www, no trailing slash, no fragment. */
function pageKey(url: string): string {
  if (!URL.canParse(url)) return url.trim().toLowerCase();
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/+$/, "");
  return `${host}${path}${parsed.search}`;
}

/** The phrase as a set of word stems, so inflected forms and word order match. */
function phraseKey(text: string): string {
  return sort([...new Set(wordStems(text))], (a, b) => a.localeCompare(b)).join(
    " ",
  );
}

/** The title's first part, before the brand separator ("Maszyny do lodów | Firma"). */
function titleHead(title: string): string {
  return title.split(/\s[|–—:-]\s|\s\|/)[0] ?? title;
}

// Paginated listings share their H1 by design.
const PAGINATION = /\/(page|strona)\/\d+|[?&](page|paged|p|strona)=\d+/i;

/** Pages the checks may name: a page canonicalized to another URL is that URL's copy. */
function ownPages(pages: LinkedPage[]) {
  return pages.filter(
    (page) =>
      !page.canonicalUrl || pageKey(page.canonicalUrl) === pageKey(page.url),
  );
}

export function buildInternalLinking(
  pages: LinkedPage[],
  ranked: RankedRow[],
  startUrl: string,
): Linking | null {
  if (pages.length === 0) return null;
  const startKey = pageKey(startUrl);
  const depthCounts = new Map<number | null, number>();
  for (const page of pages) {
    const clicks =
      page.crawlDepth === null ? null : Math.min(page.crawlDepth, DEEP_CLICKS);
    depthCounts.set(clicks, (depthCounts.get(clicks) ?? 0) + 1);
  }
  const depth = sortBy(
    [...depthCounts].map(([clicks, count]) => ({ clicks, pages: count })),
    [(row) => row.clicks ?? Number.MAX_SAFE_INTEGER, "asc"],
  );
  const counted = pages.filter(
    (page): page is LinkedPage & { inboundLinkCount: number } =>
      page.inboundLinkCount !== null,
  );
  if (counted.length === 0)
    return {
      counted: false,
      pages: pages.length,
      averageInbound: null,
      depth,
      weakImportantPages: [],
      weakImportantCount: 0,
      fewLinks: [],
      fewLinksCount: 0,
      mostLinked: [],
    };

  // The page's traffic and its top keyword from the ranked keywords.
  const traffic = new Map<string, { etv: number; top: RankedRow }>();
  for (const row of ranked) {
    const key = pageKey(row.url);
    const known = traffic.get(key);
    if (!known) traffic.set(key, { etv: row.etv ?? 0, top: row });
    else {
      known.etv += row.etv ?? 0;
      if ((row.etv ?? 0) > (known.top.etv ?? 0)) known.top = row;
    }
  }
  // Pages nothing links to are the crawl's orphan pages, reported there.
  const weak = counted.filter(
    (page) =>
      page.inboundLinkCount >= 1 &&
      page.inboundLinkCount <= FEW_LINKS &&
      pageKey(page.url) !== startKey,
  );
  const important = sortBy(
    weak.flatMap((page) => {
      const known = traffic.get(pageKey(page.url));
      return known ? [{ page, ...known }] : [];
    }),
    [(row) => row.etv, "desc"],
  );
  const importantUrls = new Set(important.map((row) => row.page.url));
  const few = sortBy(
    weak.filter((page) => !importantUrls.has(page.url)),
    [(page) => page.inboundLinkCount, "asc"],
    [(page) => page.crawlDepth ?? Number.MAX_SAFE_INTEGER, "desc"],
  );
  const total = counted.reduce((sum, page) => sum + page.inboundLinkCount, 0);
  return {
    counted: true,
    pages: pages.length,
    averageInbound: Math.round((total / counted.length) * 10) / 10,
    depth,
    weakImportantPages: important.slice(0, LIST_ROWS).map((row) => ({
      url: row.page.url,
      inbound: row.page.inboundLinkCount,
      clicks: row.page.crawlDepth,
      keyword: row.top.keyword,
      position: row.top.position,
      etv: row.top.etv,
    })),
    weakImportantCount: important.length,
    fewLinks: few.slice(0, LIST_ROWS).map((page) => ({
      url: page.url,
      inbound: page.inboundLinkCount,
      clicks: page.crawlDepth,
    })),
    fewLinksCount: few.length,
    mostLinked: sortBy(counted, [(page) => page.inboundLinkCount, "desc"])
      .slice(0, MOST_LINKED)
      .map((page) => ({ url: page.url, inbound: page.inboundLinkCount })),
  };
}

/** Two or more pages ranking for one phrase or its close variants. */
function rankingGroups(ranked: RankedRow[]): Group[] {
  const byPhrase = new Map<string, RankedRow[]>();
  for (const row of ranked) {
    const key = phraseKey(row.keyword);
    if (!key) continue;
    byPhrase.set(key, [...(byPhrase.get(key) ?? []), row]);
  }
  const groups = [...byPhrase.values()].flatMap((rows) => {
    const best = new Map<string, RankedRow>();
    for (const row of rows) {
      const key = pageKey(row.url);
      const known = best.get(key);
      if (!known || row.position < known.position) best.set(key, row);
    }
    if (best.size < 2) return [];
    const top = sortBy(rows, [(row) => row.searchVolume ?? 0, "desc"])[0];
    return [
      {
        volume: rows.reduce((sum, row) => sum + (row.searchVolume ?? 0), 0),
        group: {
          phrase: top?.keyword ?? "",
          reason: "ranking" as const,
          pages: sortBy([...best.values()], [(row) => row.position, "asc"]).map(
            (row) => ({
              url: row.url,
              position: row.position,
              searchVolume: row.searchVolume,
            }),
          ),
        },
      },
    ];
  });
  return sortBy(groups, [(row) => row.volume, "desc"]).map((row) => row.group);
}

/**
 * A page ranks for a phrase and another page is titled with that same
 * phrase. Only an exact match of the H1 or the title's first part counts:
 * product pages that add a model name to the phrase are not competing.
 */
function targetingGroups(ranked: RankedRow[], pages: LinkedPage[]): Group[] {
  const byPhrase = new Map<string, Set<string>>();
  for (const page of pages) {
    for (const text of [page.h1Text, page.title && titleHead(page.title)]) {
      const key = text ? phraseKey(text) : "";
      if (!key) continue;
      byPhrase.set(key, (byPhrase.get(key) ?? new Set()).add(page.url));
    }
  }
  const seen = new Set<string>();
  return sortBy(ranked, [(row) => row.searchVolume ?? 0, "desc"]).flatMap(
    (row) => {
      const key = phraseKey(row.keyword);
      // A one-word phrase matches too much to mean anything.
      if (key.split(" ").length < 2 || seen.has(key)) return [];
      seen.add(key);
      const others = [...(byPhrase.get(key) ?? [])].filter(
        (url) => pageKey(url) !== pageKey(row.url),
      );
      if (others.length === 0) return [];
      return [
        {
          phrase: row.keyword,
          reason: "targeting" as const,
          pages: [
            {
              url: row.url,
              position: row.position,
              searchVolume: row.searchVolume,
            },
            ...others.map((url) => ({
              url,
              position: null,
              searchVolume: null,
            })),
          ],
        },
      ];
    },
  );
}

function sameH1Groups(pages: LinkedPage[]): Group[] {
  const byH1 = new Map<string, LinkedPage[]>();
  for (const page of pages) {
    if (!page.h1Text || PAGINATION.test(page.url)) continue;
    const key = phraseKey(page.h1Text);
    if (key) byH1.set(key, [...(byH1.get(key) ?? []), page]);
  }
  return sortBy(
    [...byH1.values()].filter((group) => group.length >= 2),
    [(group) => group.length, "desc"],
  ).map((group) => ({
    phrase: group[0]?.h1Text ?? "",
    reason: "same_h1" as const,
    pages: group.map((page) => ({
      url: page.url,
      position: null,
      searchVolume: null,
    })),
  }));
}

export function buildCannibalization(
  pages: LinkedPage[],
  ranked: RankedRow[],
): Cannibalization | null {
  if (pages.length === 0 && ranked.length === 0) return null;
  const own = ownPages(pages);
  const groups: Group[] = [];
  const signatures = new Set<string>();
  for (const group of [
    ...rankingGroups(ranked),
    ...targetingGroups(ranked, own),
    ...sameH1Groups(own),
  ]) {
    // The same pages found twice (ranking and title) are one group.
    const signature = sort(
      [...new Set(group.pages.map((p) => pageKey(p.url)))],
      (a, b) => a.localeCompare(b),
    ).join("\n");
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    groups.push(group);
  }
  const urls = new Set(
    groups.flatMap((group) => group.pages.map((page) => pageKey(page.url))),
  );
  return {
    keywordsChecked: ranked.length,
    count: groups.length,
    pages: urls.size,
    groups: groups.slice(0, MAX_GROUPS).map((group) => ({
      ...group,
      pages: group.pages.slice(0, PAGES_PER_GROUP),
    })),
  };
}
