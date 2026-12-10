import { and, asc, desc, eq, exists, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  reports,
  websiteAuditAnchors,
  websiteAuditCompetitors,
  websiteAuditErrors,
  websiteAuditKeywords,
  websiteAuditPlugins,
  websiteAuditReferringDomains,
  websiteAudits,
} from "@/db/schema";
import type { ErrorCode } from "@/shared/error-codes";
import type {
  StoredStartData,
  WebsiteAuditRecord,
  WebsiteAuditRow,
} from "./websiteAuditRecord";
import type { WebsiteAuditListLink } from "@/types/schemas/websiteAuditVisibility";

// Backing store for stored website audits. Reads and writes filter on
// `project_id` as well as `id`; the child tables carry no project column and
// are only read after their parent matched. `findByAiRunId` is the one bare-id
// read: the AI visibility workflow has a run id, not a project.

type StartDataInput = StoredStartData & {
  readinessAuditId: string | null;
  /** Ranked keywords beyond the ones the visibility part shows. */
  rankedMore: NonNullable<StoredStartData["visibility"]["rankedKeywords"]>;
};

async function loadRecord(
  row: WebsiteAuditRow | undefined,
): Promise<WebsiteAuditRecord | null> {
  if (!row) return null;
  const [keywords, competitors, plugins, errors, referringDomainRows, anchors] =
    await Promise.all([
      db
        .select()
        .from(websiteAuditKeywords)
        .where(eq(websiteAuditKeywords.websiteAuditId, row.id))
        .orderBy(
          asc(websiteAuditKeywords.kind),
          asc(websiteAuditKeywords.rank),
        ),
      db
        .select()
        .from(websiteAuditCompetitors)
        .where(eq(websiteAuditCompetitors.websiteAuditId, row.id))
        .orderBy(asc(websiteAuditCompetitors.rank)),
      db
        .select()
        .from(websiteAuditPlugins)
        .where(eq(websiteAuditPlugins.websiteAuditId, row.id))
        .orderBy(asc(websiteAuditPlugins.slug)),
      db
        .select({
          section: websiteAuditErrors.section,
          message: websiteAuditErrors.message,
        })
        .from(websiteAuditErrors)
        .where(eq(websiteAuditErrors.websiteAuditId, row.id))
        .orderBy(asc(websiteAuditErrors.section)),
      db
        .select()
        .from(websiteAuditReferringDomains)
        .where(eq(websiteAuditReferringDomains.websiteAuditId, row.id))
        .orderBy(asc(websiteAuditReferringDomains.rank)),
      db
        .select()
        .from(websiteAuditAnchors)
        .where(eq(websiteAuditAnchors.websiteAuditId, row.id))
        .orderBy(asc(websiteAuditAnchors.rank)),
    ]);
  return {
    ...row,
    keywords,
    competitors,
    plugins,
    errors,
    referringDomainRows,
    anchors,
  };
}

function startDataRows(id: string, data: StartDataInput) {
  const { visibility, security } = data;
  const keywords: (typeof websiteAuditKeywords.$inferInsert)[] = [
    ...(visibility.rankedKeywords ?? []).map((k, rank) => ({
      id: crypto.randomUUID(),
      websiteAuditId: id,
      kind: "ranked" as const,
      rank,
      keyword: k.keyword,
      position: k.position,
      searchVolume: k.searchVolume,
      url: k.url,
      etv: k.etv,
    })),
    ...data.rankedMore.map((k, rank) => ({
      id: crypto.randomUUID(),
      websiteAuditId: id,
      kind: "ranked_more" as const,
      rank,
      keyword: k.keyword,
      position: k.position,
      searchVolume: k.searchVolume,
      url: k.url,
      etv: k.etv,
    })),
    ...(visibility.aiOverview?.keywords ?? []).map((k, rank) => ({
      id: crypto.randomUUID(),
      websiteAuditId: id,
      kind: "ai_overview" as const,
      rank,
      keyword: k.keyword,
      searchVolume: k.searchVolume,
      url: k.url,
    })),
    ...(visibility.opportunities ?? [])
      .flatMap((o) => o.ideas.map((idea) => ({ seed: o.seed, ...idea })))
      .map((idea, rank) => ({
        id: crypto.randomUUID(),
        websiteAuditId: id,
        kind: "opportunity" as const,
        rank,
        seed: idea.seed,
        keyword: idea.keyword,
        searchVolume: idea.searchVolume,
        difficulty: idea.difficulty,
      })),
  ];
  const competitors = (visibility.competitors ?? []).map((c, rank) => ({
    websiteAuditId: id,
    domain: c.domain,
    rank,
    avgPosition: c.avgPosition,
    sharedKeywords: c.sharedKeywords,
    organicKeywords: c.organicKeywords,
    top3: c.top3,
    top10: c.top10,
    top50: c.top50,
    backlinks: c.backlinks?.backlinks ?? null,
    referringDomains: c.backlinks?.referringDomains ?? null,
    backlinkRank: c.backlinks?.rank ?? null,
  }));
  const backlinks = visibility.backlinks;
  const referringDomains = (backlinks?.topReferringDomains ?? []).map(
    (d, rank) => ({
      websiteAuditId: id,
      domain: d.domain,
      rank,
      backlinks: d.backlinks,
      domainRank: d.rank,
      spamScore: d.spamScore,
      firstSeen: d.firstSeen,
    }),
  );
  const anchors = (backlinks?.anchorSample?.anchors ?? []).map((a, rank) => ({
    websiteAuditId: id,
    rank,
    ...a,
  }));
  const plugins = (security?.wordpress?.plugins ?? []).map((p) => ({
    websiteAuditId: id,
    slug: p.slug,
    version: p.version,
    latestVersion: p.latestVersion,
    status: p.status,
  }));
  const errors = data.errors.map((e) => ({ websiteAuditId: id, ...e }));
  return { keywords, competitors, plugins, errors, referringDomains, anchors };
}

/** The backlink profile's scalars on the audit row; its lists are child rows. */
function backlinkColumns(backlinks: StartDataInput["visibility"]["backlinks"]) {
  return {
    referringPages: backlinks?.referringPages ?? null,
    brokenBacklinks: backlinks?.brokenBacklinks ?? null,
    backlinksSpamScore: backlinks?.spamScore ?? null,
    referringDomainsYearAgo: backlinks?.year?.referringDomainsYearAgo ?? null,
    newReferringDomainsYear: backlinks?.year?.newReferringDomains ?? null,
    lostReferringDomainsYear: backlinks?.year?.lostReferringDomains ?? null,
    backlinkSampleDomains: backlinks?.anchorSample?.domains ?? null,
    backlinkSampleDofollow: backlinks?.anchorSample?.dofollowDomains ?? null,
  };
}

export const WebsiteAuditRepository = {
  async create(row: {
    id: string;
    projectId: string;
    url: string;
    host: string;
    locationCode: number;
    languageCode: string;
    maxPages: number;
    siteAuditId: string;
    estimatedCostUsd: number | null;
    capUsd: number | null;
  }): Promise<void> {
    await db
      .insert(websiteAudits)
      .values({ ...row, createdAt: new Date().toISOString() });
  },

  /** Stores the start-time data in one batch: scalars plus child rows. */
  async saveStartData(id: string, data: StartDataInput): Promise<void> {
    const { visibility, security } = data;
    const wordpress = security?.wordpress ?? null;
    const rows = startDataRows(id, data);
    await runBatch((tx) => [
      tx
        .update(websiteAudits)
        .set({
          readinessAuditId: data.readinessAuditId,
          organicTraffic: visibility.overview?.organicTraffic ?? null,
          organicKeywords: visibility.overview?.organicKeywords ?? null,
          top3: visibility.overview?.top3 ?? null,
          top10: visibility.overview?.top10 ?? null,
          top50: visibility.overview?.top50 ?? null,
          aiOverviewCitedKeywords: visibility.aiOverview?.citedKeywords ?? null,
          backlinks: visibility.backlinks?.backlinks ?? null,
          referringDomains: visibility.backlinks?.referringDomains ?? null,
          backlinkRank: visibility.backlinks?.rank ?? null,
          ...backlinkColumns(visibility.backlinks),
          securityChecked: security !== null,
          httpsServed: security?.https.served ?? null,
          httpRedirectsToHttps: security?.https.httpRedirectsToHttps ?? null,
          certNotAfter: security?.certificate?.notAfter ?? null,
          certError: security?.certificateError ?? null,
          wordpressDetected: security ? wordpress !== null : null,
          wpVersionOnSite: wordpress?.versionOnSite ?? null,
          wpVersionExposed: wordpress?.versionExposed ?? null,
          wpLatestVersion: wordpress?.latestVersion ?? null,
          xmlrpcEnabled: wordpress?.xmlrpcEnabled ?? null,
          debugLogExposed: wordpress?.debugLogExposed ?? null,
        })
        .where(eq(websiteAudits.id, id)),
      // One row per statement keeps each under D1's bound-parameter cap.
      ...rows.keywords.map((r) => tx.insert(websiteAuditKeywords).values(r)),
      ...rows.competitors.map((r) =>
        tx.insert(websiteAuditCompetitors).values(r),
      ),
      ...rows.plugins.map((r) => tx.insert(websiteAuditPlugins).values(r)),
      ...rows.errors.map((r) => tx.insert(websiteAuditErrors).values(r)),
      ...rows.referringDomains.map((r) =>
        tx.insert(websiteAuditReferringDomains).values(r),
      ),
      ...rows.anchors.map((r) => tx.insert(websiteAuditAnchors).values(r)),
    ]);
  },

  async setAiRun(
    id: string,
    input: { aiRunId: string; brandAnalysisPlanned: boolean },
  ): Promise<void> {
    await db
      .update(websiteAudits)
      .set({
        aiRunId: input.aiRunId,
        brandAnalysisPlanned: input.brandAnalysisPlanned,
      })
      .where(eq(websiteAudits.id, id));
  },

  /** Internal workflow path only: the run id is the caller's authority. */
  async findByAiRunId(aiRunId: string): Promise<WebsiteAuditRow | null> {
    const [row] = await db
      .select()
      .from(websiteAudits)
      .where(eq(websiteAudits.aiRunId, aiRunId))
      .limit(1);
    return row ?? null;
  },

  async setBrandAnalysis(
    id: string,
    input: { runId: string } | { error: ErrorCode },
  ): Promise<void> {
    await db
      .update(websiteAudits)
      .set(
        "runId" in input
          ? { brandAnalysisRunId: input.runId, brandAnalysisError: null }
          : { brandAnalysisError: input.error },
      )
      .where(eq(websiteAudits.id, id));
  },

  async get(projectId: string, id: string): Promise<WebsiteAuditRecord | null> {
    const [row] = await db
      .select()
      .from(websiteAudits)
      .where(
        and(eq(websiteAudits.id, id), eq(websiteAudits.projectId, projectId)),
      )
      .limit(1);
    return loadRecord(row);
  },

  async getBySiteAudit(
    projectId: string,
    siteAuditId: string,
  ): Promise<WebsiteAuditRecord | null> {
    const [row] = await db
      .select()
      .from(websiteAudits)
      .where(
        and(
          eq(websiteAudits.siteAuditId, siteAuditId),
          eq(websiteAudits.projectId, projectId),
        ),
      )
      .limit(1);
    return loadRecord(row);
  },

  async getLatest(projectId: string): Promise<WebsiteAuditRecord | null> {
    const [row] = await db
      .select()
      .from(websiteAudits)
      .where(eq(websiteAudits.projectId, projectId))
      .orderBy(desc(websiteAudits.createdAt))
      .limit(1);
    return loadRecord(row);
  },

  async listLinks(projectId: string): Promise<WebsiteAuditListLink[]> {
    const rows = await db
      .select({
        siteAuditId: websiteAudits.siteAuditId,
        websiteAuditId: websiteAudits.id,
      })
      .from(websiteAudits)
      .where(
        and(
          eq(websiteAudits.projectId, projectId),
          isNotNull(websiteAudits.siteAuditId),
        ),
      );
    return rows.flatMap((r) =>
      r.siteAuditId
        ? [{ siteAuditId: r.siteAuditId, websiteAuditId: r.websiteAuditId }]
        : [],
    );
  },

  /**
   * The site and crawl of the newest audit linked to this report,
   * project-scoped.
   */
  async findSiteByReport(
    projectId: string,
    reportId: string,
  ): Promise<{
    url: string;
    host: string;
    siteAuditId: string | null;
  } | null> {
    const [row] = await db
      .select({
        url: websiteAudits.url,
        host: websiteAudits.host,
        siteAuditId: websiteAudits.siteAuditId,
      })
      .from(websiteAudits)
      .where(
        and(
          eq(websiteAudits.projectId, projectId),
          eq(websiteAudits.reportId, reportId),
        ),
      )
      .orderBy(desc(websiteAudits.createdAt))
      .limit(1);
    return row ?? null;
  },

  /** False when the audit or the report is not in this project. */
  async linkReport(
    projectId: string,
    id: string,
    reportId: string,
  ): Promise<boolean> {
    const updated = await db
      .update(websiteAudits)
      .set({ reportId })
      .where(
        and(
          eq(websiteAudits.id, id),
          eq(websiteAudits.projectId, projectId),
          exists(
            db
              .select({ id: reports.id })
              .from(reports)
              .where(
                and(eq(reports.id, reportId), eq(reports.projectId, projectId)),
              ),
          ),
        ),
      )
      .returning({ id: websiteAudits.id });
    return updated.length > 0;
  },
};
