import { sortBy } from "remeda";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { BacklinksService } from "@/server/features/backlinks/services/BacklinksService";
import type { createDataforseoClient } from "@/server/lib/dataforseo";
import { toolErrorMessage } from "@/server/mcp/tool-error-message";
import {
  ANCHOR_SAMPLE_DOMAINS,
  COMPETITOR_BACKLINKS,
  TOP_REFERRING_DOMAINS,
} from "./websiteAuditQuote";
import type { WebsiteAuditStartResult } from "@/types/schemas/websiteAudit";
import type {
  BacklinkCounts,
  WebsiteAuditBacklinks,
} from "@/types/schemas/websiteAuditBacklinks";

// The website audit's backlink profile: the summary and a year of history
// (the backlinks overview the app already shows), the strongest referring
// domains, and the link texts of the strongest link from each linking domain.
// Every call goes through the metered client the caller built.

type Client = ReturnType<typeof createDataforseoClient>;
type Competitors = NonNullable<
  WebsiteAuditStartResult["visibility"]["competitors"]
>;

const ANCHORS_SHOWN = 10;

const round = (value: number | null | undefined) =>
  value == null ? null : Math.round(value);

function sumOrNull(values: (number | null)[]) {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

/** Link texts by how many linking domains use them, the strongest link of each domain. */
async function fetchAnchorSample(
  client: Client,
  host: string,
): Promise<WebsiteAuditBacklinks["anchorSample"]> {
  const { items } = await client.backlinks.rows({
    target: host,
    limit: ANCHOR_SAMPLE_DOMAINS,
    mode: "one_per_domain",
    orderBy: ["domain_from_rank,desc"],
  });
  const anchors = new Map<
    string,
    { anchor: string; domains: number; dofollowDomains: number }
  >();
  for (const item of items) {
    const anchor = (item.anchor ?? "").replace(/\s+/g, " ").trim();
    const key = anchor.toLowerCase();
    const row = anchors.get(key) ?? { anchor, domains: 0, dofollowDomains: 0 };
    row.domains += 1;
    if (item.dofollow) row.dofollowDomains += 1;
    anchors.set(key, row);
  }
  return {
    domains: items.length,
    dofollowDomains: items.filter((item) => item.dofollow).length,
    anchors: sortBy(
      [...anchors.values()],
      [(row) => row.domains, "desc"],
    ).slice(0, ANCHORS_SHOWN),
  };
}

export async function fetchBacklinkProfile(
  client: Client,
  host: string,
  billing: BillingCustomerContext,
): Promise<WebsiteAuditBacklinks> {
  const [{ overview }, domains, anchorSample] = await Promise.all([
    BacklinksService.profileOverview({ target: host }, billing),
    client.backlinks.referringDomains({
      target: host,
      limit: TOP_REFERRING_DOMAINS,
      orderBy: ["rank,desc"],
    }),
    // The sample is a nice-to-have: the profile stands without it.
    fetchAnchorSample(client, host).catch((error: unknown) => {
      console.warn(
        `[website-audit] anchor sample for ${host}: ${toolErrorMessage(error)}`,
      );
      return null;
    }),
  ]);
  const { summary } = overview;
  // The history has one snapshot per finished month; the oldest is a year ago.
  const history = sortBy(overview.trends, [(row) => row.date, "asc"]);
  return {
    backlinks: summary.backlinks,
    referringDomains: summary.referringDomains,
    rank: summary.rank,
    referringPages: summary.referringPages,
    brokenBacklinks: summary.brokenBacklinks,
    spamScore: round(summary.backlinksSpamScore),
    year:
      overview.newLostTrends.length > 0
        ? {
            referringDomainsYearAgo: history[0]?.referringDomains ?? null,
            newReferringDomains: sumOrNull(
              overview.newLostTrends.map((row) => row.newReferringDomains),
            ),
            lostReferringDomains: sumOrNull(
              overview.newLostTrends.map((row) => row.lostReferringDomains),
            ),
          }
        : null,
    topReferringDomains: domains.items.flatMap((item) =>
      item.domain
        ? [
            {
              domain: item.domain,
              backlinks: item.backlinks ?? null,
              rank: round(item.rank),
              spamScore: round(item.backlinks_spam_score),
              firstSeen: item.first_seen?.slice(0, 10) ?? null,
            },
          ]
        : [],
    ),
    anchorSample,
  };
}

/** Backlink counts for the first competitors, so the report can compare. */
export async function withCompetitorBacklinks(
  client: Client,
  rows: Competitors,
  errors: WebsiteAuditStartResult["errors"],
): Promise<Competitors> {
  const summaries = await Promise.allSettled(
    rows
      .slice(0, COMPETITOR_BACKLINKS)
      .map((row) => client.backlinks.summary({ target: row.domain })),
  );
  return rows.map((row, i) => {
    const summary = summaries.at(i);
    if (summary?.status === "rejected")
      errors.push({
        section: `competitor backlinks: ${row.domain}`,
        message: toolErrorMessage(summary.reason),
      });
    const item = summary?.status === "fulfilled" ? summary.value : null;
    const backlinks: BacklinkCounts | null = item
      ? {
          backlinks: item.backlinks ?? null,
          referringDomains: item.referring_domains ?? null,
          rank: round(item.rank),
        }
      : null;
    return { ...row, backlinks };
  });
}
