import { z } from "zod";
import { mapKeywordItem } from "@/server/features/domain/services/domainKeywordMapper";
import {
  AI_OVERVIEW_KEYWORDS,
  COMPETITOR_RANKINGS,
} from "@/server/features/website-audit/services/websiteAuditQuote";
import type { createDataforseoClient } from "@/server/lib/dataforseo";
import { toolErrorMessage } from "@/server/mcp/tool-error-message";
import type {
  RankBuckets,
  WebsiteAuditStartResult,
} from "@/types/schemas/websiteAudit";

// The website audit's paid organic lookups that no other service returns in
// this shape: rank buckets, AI Overview citations and competitor rankings.
// Every call goes through the metered client the caller built.

type Client = ReturnType<typeof createDataforseoClient>;
type LabsMarket = { locationCode: number; languageCode: string };
type Visibility = WebsiteAuditStartResult["visibility"];

const count = z.number().nullish();
// Provider data: the rank overview's organic block, position counts included.
const organicMetricsSchema = z.looseObject({
  etv: count,
  count,
  pos_1: count,
  pos_2_3: count,
  pos_4_10: count,
  pos_11_20: count,
  pos_21_30: count,
  pos_31_40: count,
  pos_41_50: count,
});

/** The sum, or null when the provider left any of the counts out. */
function sum(...values: (number | null | undefined)[]) {
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return total;
}

const round = (value: number | null | undefined) =>
  value == null ? null : Math.round(value);

/** Organic traffic and keywords with the TOP 3 / 10 / 50 keyword counts. */
export async function fetchRankOverview(
  client: Client,
  target: string,
  market: LabsMarket,
): Promise<
  {
    organicTraffic: number | null;
    organicKeywords: number | null;
  } & RankBuckets
> {
  const [item] = await client.domain.rankOverview({ target, ...market });
  // An answered lookup with no item means the domain ranks for no keyword in
  // the provider's index for this market: zeros, not missing data.
  if (!item)
    return {
      organicTraffic: 0,
      organicKeywords: 0,
      top3: 0,
      top10: 0,
      top50: 0,
    };
  const organic = organicMetricsSchema.safeParse(item.metrics?.organic).data;
  const top3 = sum(organic?.pos_1, organic?.pos_2_3);
  const top10 = sum(top3, organic?.pos_4_10);
  return {
    organicTraffic: round(organic?.etv),
    organicKeywords: round(organic?.count),
    top3,
    top10,
    top50: sum(
      top10,
      organic?.pos_11_20,
      organic?.pos_21_30,
      organic?.pos_31_40,
      organic?.pos_41_50,
    ),
  };
}

/** Keywords whose AI Overview cites the site: the total and the top ones. */
export async function fetchAiOverviewCitations(
  client: Client,
  target: string,
  market: LabsMarket,
): Promise<NonNullable<Visibility["aiOverview"]>> {
  const page = await client.domain.rankedKeywords({
    target,
    ...market,
    limit: AI_OVERVIEW_KEYWORDS,
    orderBy: ["ranked_serp_element.serp_item.etv,desc"],
    itemTypes: ["ai_overview_reference"],
  });
  return {
    // No result at all is an answered lookup with nothing cited.
    citedKeywords: page.totalCount ?? (page.items.length ? null : 0),
    keywords: page.items.flatMap((item) => {
      const row = mapKeywordItem(item);
      return row
        ? [
            {
              keyword: row.keyword,
              searchVolume: row.searchVolume,
              url: row.url,
            },
          ]
        : [];
    }),
  };
}

/**
 * Adds each of the first competitors' own rankings. A domain whose lookup
 * fails keeps null buckets and gets an errors entry.
 */
export async function withCompetitorRankings(
  client: Client,
  rows: {
    domain: string;
    avgPosition: number | null;
    sharedKeywords: number | null;
  }[],
  market: LabsMarket,
  errors: WebsiteAuditStartResult["errors"],
): Promise<NonNullable<Visibility["competitors"]>> {
  const rankings = await Promise.allSettled(
    rows
      .slice(0, COMPETITOR_RANKINGS)
      .map((row) => fetchRankOverview(client, row.domain, market)),
  );
  return rows.map((row, i) => {
    const ranking = rankings.at(i);
    if (ranking?.status === "rejected")
      errors.push({
        section: `competitors: ${row.domain}`,
        message: toolErrorMessage(ranking.reason),
      });
    const overview = ranking?.status === "fulfilled" ? ranking.value : null;
    return {
      ...row,
      organicKeywords: overview?.organicKeywords ?? null,
      backlinks: null,
      top3: overview?.top3 ?? null,
      top10: overview?.top10 ?? null,
      top50: overview?.top50 ?? null,
    };
  });
}
