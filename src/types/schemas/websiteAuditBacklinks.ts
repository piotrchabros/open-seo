// The website audit's backlink profile, read with the visibility part.

export type BacklinkCounts = {
  backlinks: number | null;
  referringDomains: number | null;
  rank: number | null;
};

export type WebsiteAuditBacklinks = BacklinkCounts & {
  referringPages: number | null;
  brokenBacklinks: number | null;
  /** 0-100: how spammy the linking sites look. */
  spamScore: number | null;
  /** From the last year of history; null when the provider has none. */
  year: {
    referringDomainsYearAgo: number | null;
    newReferringDomains: number | null;
    lostReferringDomains: number | null;
  } | null;
  /** At most 10, strongest first. */
  topReferringDomains: {
    domain: string;
    backlinks: number | null;
    rank: number | null;
    spamScore: number | null;
    firstSeen: string | null;
  }[];
  /**
   * The strongest link from each of up to 100 domains. An empty anchor is a
   * link without text, usually an image. Null when the sample failed.
   */
  anchorSample: {
    domains: number;
    dofollowDomains: number;
    /** At most 10, most used first. */
    anchors: { anchor: string; domains: number; dofollowDomains: number }[];
  } | null;
};
