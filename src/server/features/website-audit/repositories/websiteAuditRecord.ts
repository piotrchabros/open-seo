import type {
  websiteAuditCompetitors,
  websiteAuditKeywords,
  websiteAuditPlugins,
  websiteAudits,
} from "@/db/schema";
import type { WebsiteAuditStartResult } from "@/types/schemas/websiteAudit";
import type { WebsiteSecurity } from "@/types/schemas/websiteAuditSecurity";

export type WebsiteAuditRow = typeof websiteAudits.$inferSelect;
export type WebsiteAuditRecord = WebsiteAuditRow & {
  keywords: (typeof websiteAuditKeywords.$inferSelect)[];
  competitors: (typeof websiteAuditCompetitors.$inferSelect)[];
  plugins: (typeof websiteAuditPlugins.$inferSelect)[];
  errors: { section: string; message: string }[];
};

export type StoredStartData = {
  visibility: Omit<WebsiteAuditStartResult["visibility"], "aiVisibility">;
  security: WebsiteSecurity | null;
  errors: { section: string; message: string }[];
};

/** Rebuilds the start result's stored parts; the certificate's days left are computed now. */
export function recordToStartData(
  record: WebsiteAuditRecord,
  now = Date.now(),
): StoredStartData {
  const of = (kind: string) => record.keywords.filter((k) => k.kind === kind);
  const ranked = of("ranked");
  const aiOverview = of("ai_overview");
  const opportunities = new Map<
    string,
    {
      keyword: string;
      searchVolume: number | null;
      difficulty: number | null;
    }[]
  >();
  for (const k of of("opportunity")) {
    const ideas = opportunities.get(k.seed ?? "") ?? [];
    ideas.push({
      keyword: k.keyword,
      searchVolume: k.searchVolume,
      difficulty: k.difficulty,
    });
    opportunities.set(k.seed ?? "", ideas);
  }
  const hasOverview = [
    record.organicTraffic,
    record.organicKeywords,
    record.top3,
    record.top10,
    record.top50,
  ].some((v) => v !== null);
  const hasBacklinks = [
    record.backlinks,
    record.referringDomains,
    record.backlinkRank,
  ].some((v) => v !== null);

  return {
    visibility: {
      overview: hasOverview
        ? {
            organicTraffic: record.organicTraffic,
            organicKeywords: record.organicKeywords,
            top3: record.top3,
            top10: record.top10,
            top50: record.top50,
          }
        : null,
      aiOverview:
        record.aiOverviewCitedKeywords !== null || aiOverview.length > 0
          ? {
              citedKeywords: record.aiOverviewCitedKeywords,
              keywords: aiOverview.map((k) => ({
                keyword: k.keyword,
                searchVolume: k.searchVolume,
                url: k.url,
              })),
            }
          : null,
      backlinks: hasBacklinks
        ? {
            backlinks: record.backlinks,
            referringDomains: record.referringDomains,
            rank: record.backlinkRank,
          }
        : null,
      rankedKeywords:
        ranked.length > 0
          ? ranked.map((k) => ({
              keyword: k.keyword,
              position: k.position ?? 0,
              searchVolume: k.searchVolume,
              url: k.url ?? "",
              etv: k.etv,
            }))
          : null,
      competitors:
        record.competitors.length > 0
          ? record.competitors.map((c) => ({
              domain: c.domain,
              avgPosition: c.avgPosition,
              sharedKeywords: c.sharedKeywords,
              organicKeywords: c.organicKeywords,
              top3: c.top3,
              top10: c.top10,
              top50: c.top50,
            }))
          : null,
      opportunities:
        opportunities.size > 0
          ? [...opportunities].map(([seed, ideas]) => ({ seed, ideas }))
          : null,
    },
    security: record.securityChecked ? recordSecurity(record, now) : null,
    errors: record.errors,
  };
}

function recordSecurity(
  record: WebsiteAuditRecord,
  now: number,
): WebsiteSecurity {
  const notAfter = record.certNotAfter;
  return {
    host: record.host,
    https: {
      served: record.httpsServed ?? false,
      httpRedirectsToHttps: record.httpRedirectsToHttps,
    },
    certificate: notAfter
      ? {
          notAfter,
          daysLeft: Math.floor((Date.parse(notAfter) - now) / 86_400_000),
        }
      : null,
    certificateError: record.certError,
    wordpress: record.wordpressDetected
      ? {
          versionOnSite: record.wpVersionOnSite,
          versionExposed: record.wpVersionExposed ?? false,
          latestVersion: record.wpLatestVersion,
          plugins: record.plugins.map((p) => ({
            slug: p.slug,
            version: p.version,
            latestVersion: p.latestVersion,
            status: p.status,
          })),
          outdatedPlugins: record.plugins.filter((p) => p.status === "outdated")
            .length,
          closedPlugins: record.plugins.filter((p) => p.status === "closed")
            .length,
          xmlrpcEnabled: record.xmlrpcEnabled,
          debugLogExposed: record.debugLogExposed,
        }
      : null,
  };
}
