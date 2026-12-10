// The website audit's architecture part: how pages link to each other and
// which pages compete for the same search phrases.

/** Why a group of pages counts as competing for one phrase. */
export type CannibalizationReason =
  /** Two or more pages rank for the phrase or a close variant of it. */
  | "ranking"
  /** A page ranks for the phrase and another page's title or H1 is that phrase. */
  | "targeting"
  /** Pages share the same H1. */
  | "same_h1";

export type WebsiteAuditArchitecture = {
  websiteAuditId: string | null;
  siteAuditId: string;
  url: string;
  state: "running" | "ready";
  progress: string | null;
  internalLinking: {
    /**
     * False when the crawl did not count the links (an audit from before the
     * count, or a link graph cut short by the crawl's storage budget). The
     * lists are then empty and the report says "nie sprawdzano".
     */
    counted: boolean;
    /** Indexable pages read. */
    pages: number;
    /** Links from other crawled pages, per page; one decimal. */
    averageInbound: number | null;
    /**
     * Pages by clicks from the start page. `clicks` 4 means 4 or more; null
     * means the page was found only in the sitemap.
     */
    depth: { clicks: number | null; pages: number }[];
    /** Pages with Google traffic and at most 2 links from other pages, most traffic first. At most 10. */
    weakImportantPages: {
      url: string;
      inbound: number;
      clicks: number | null;
      /** The page's top keyword by traffic. */
      keyword: string;
      position: number;
      etv: number | null;
    }[];
    weakImportantCount: number;
    /** Other pages with at most 2 links from other pages, fewest first. At most 10. */
    fewLinks: { url: string; inbound: number; clicks: number | null }[];
    fewLinksCount: number;
    /** At most 5. */
    mostLinked: { url: string; inbound: number }[];
  } | null;
  cannibalization: {
    /** Ranked keywords compared (the audit's top keywords by traffic). */
    keywordsChecked: number;
    count: number;
    /** Distinct pages across the groups. */
    pages: number;
    /** At most 15: ranking first, then targeting, then same H1. */
    groups: {
      phrase: string;
      reason: CannibalizationReason;
      /** At most 6. Position and search volume only for pages that rank for the phrase. */
      pages: {
        url: string;
        position: number | null;
        searchVolume: number | null;
      }[];
    }[];
  } | null;
};
