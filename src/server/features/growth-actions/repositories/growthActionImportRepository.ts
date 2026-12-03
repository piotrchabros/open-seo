import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { chunk, groupBy } from "remeda";
import { db } from "@/db";
import {
  aiPrompts,
  auditIssues,
  auditPages,
  audits,
  citedPageCompetitors,
  citedPages,
  contentItems,
  contentRecommendations,
  growthActionSources,
  projectCompetitors,
  schemaRecommendations,
} from "@/db/schema";
import { AuditStatus } from "@/shared/audit-status";

// D1 caps bound parameters at ~100 per statement, so audit id lists are split.
const IDS_PER_STATEMENT = 90;
// Pages kept per (audit, issue type) as the action's targets.
const PAGES_PER_ISSUE = 25;

// Sources the importer already knows. A subquery, so the list never travels as
// bound parameters.
function knownSourceIds(
  projectId: string,
  column:
    | typeof growthActionSources.contentRecommendationId
    | typeof growthActionSources.schemaRecommendationId
    | typeof growthActionSources.citedPageId,
) {
  return db
    .select({ id: column })
    .from(growthActionSources)
    .where(
      and(eq(growthActionSources.projectId, projectId), isNotNull(column)),
    );
}

// Completed audits of the project, narrowed to the requested ids and
// project-scoped, so an id from another project matches nothing.
function inProjectAudits(projectId: string, auditIds: string[]) {
  return and(eq(audits.projectId, projectId), inArray(audits.id, auditIds));
}

/** Reads the growth-action importer needs, each scoped to one project. */
export const GrowthActionImportRepository = {
  /** Open or user-closed recommendations, plus any already stored as a source. */
  listContentFindings(projectId: string) {
    return db
      .select({
        ...getTableColumns(contentRecommendations),
        promptText: aiPrompts.text,
        promptTopic: aiPrompts.topic,
        itemStatus: contentItems.status,
        itemIndexState: contentItems.indexState,
        itemTitle: contentItems.title,
        itemPublicationUrl: contentItems.publicationUrl,
      })
      .from(contentRecommendations)
      .leftJoin(aiPrompts, eq(aiPrompts.id, contentRecommendations.promptId))
      .leftJoin(
        contentItems,
        eq(contentItems.id, contentRecommendations.contentItemId),
      )
      .where(
        and(
          eq(contentRecommendations.projectId, projectId),
          or(
            ne(contentRecommendations.status, "done"),
            eq(contentRecommendations.closedByUser, true),
            inArray(
              contentRecommendations.id,
              knownSourceIds(
                projectId,
                growthActionSources.contentRecommendationId,
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(contentRecommendations.id));
  },

  /** Unresolved recommendations, plus any already stored as a source. */
  listSchemaFindings(projectId: string) {
    const { generatedMarkup: _generatedMarkup, ...columns } = getTableColumns(
      schemaRecommendations,
    );
    return db
      .select(columns)
      .from(schemaRecommendations)
      .where(
        and(
          eq(schemaRecommendations.projectId, projectId),
          or(
            ne(schemaRecommendations.stage, "resolved"),
            inArray(
              schemaRecommendations.id,
              knownSourceIds(
                projectId,
                growthActionSources.schemaRecommendationId,
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(schemaRecommendations.id));
  },

  /**
   * Listicles and directories that were read without finding the brand, plus
   * any page already stored as a source. Only competitors that are still
   * tracked are returned.
   */
  async listCitedPageFindings(projectId: string) {
    const [pages, competitors] = await Promise.all([
      db
        .select()
        .from(citedPages)
        .where(
          and(
            eq(citedPages.projectId, projectId),
            or(
              and(
                inArray(citedPages.class, ["listicle", "directory"]),
                eq(citedPages.checkStatus, "checked"),
                eq(citedPages.brandPresent, false),
              ),
              inArray(
                citedPages.id,
                knownSourceIds(projectId, growthActionSources.citedPageId),
              ),
            ),
          ),
        )
        .orderBy(asc(citedPages.urlKey)),
      db
        .select({
          citedPageId: citedPageCompetitors.citedPageId,
          name: citedPageCompetitors.name,
        })
        .from(citedPageCompetitors)
        .innerJoin(
          citedPages,
          eq(citedPages.id, citedPageCompetitors.citedPageId),
        )
        .innerJoin(
          projectCompetitors,
          and(
            eq(projectCompetitors.projectId, citedPages.projectId),
            eq(projectCompetitors.domain, citedPageCompetitors.domain),
          ),
        )
        .where(eq(citedPages.projectId, projectId))
        .orderBy(asc(citedPageCompetitors.domain)),
    ]);
    const byPage = groupBy(competitors, (row) => row.citedPageId);
    return pages.map((page) => ({
      ...page,
      competitors: byPage[page.id] ?? [],
    }));
  },

  listCompletedAudits(projectId: string) {
    return db
      .select({
        id: audits.id,
        startUrl: audits.startUrl,
        completedAt: audits.completedAt,
        config: audits.config,
      })
      .from(audits)
      .where(
        and(
          eq(audits.projectId, projectId),
          eq(audits.status, AuditStatus.Completed),
          isNotNull(audits.completedAt),
        ),
      )
      .orderBy(desc(audits.completedAt));
  },

  /** Distinct affected pages per (audit, issue type, severity), counted in SQL. */
  async getIssueCounts(projectId: string, auditIds: string[]) {
    const rows = await Promise.all(
      chunk(auditIds, IDS_PER_STATEMENT).map((part) =>
        db
          .select({
            auditId: auditIssues.auditId,
            issueType: auditIssues.issueType,
            severity: auditIssues.severity,
            pages: countDistinct(auditIssues.pageUrl),
          })
          .from(auditIssues)
          .innerJoin(audits, eq(audits.id, auditIssues.auditId))
          .where(inProjectAudits(projectId, part))
          .groupBy(
            auditIssues.auditId,
            auditIssues.issueType,
            auditIssues.severity,
          ),
      ),
    );
    return rows.flat();
  },

  /** At most 25 distinct pages per (audit, issue type), in url order. */
  async listIssuePages(projectId: string, auditIds: string[]) {
    const rows = await Promise.all(
      chunk(auditIds, IDS_PER_STATEMENT).map((part) => {
        const ranked = db
          .select({
            auditId: auditIssues.auditId,
            issueType: auditIssues.issueType,
            pageUrl: auditIssues.pageUrl,
            n: sql<number>`row_number() over (partition by ${auditIssues.auditId}, ${auditIssues.issueType} order by ${auditIssues.pageUrl})`.as(
              "n",
            ),
          })
          .from(auditIssues)
          .innerJoin(audits, eq(audits.id, auditIssues.auditId))
          .where(inProjectAudits(projectId, part))
          .groupBy(
            auditIssues.auditId,
            auditIssues.issueType,
            auditIssues.pageUrl,
          )
          .as("ranked");
        return db
          .select({
            auditId: ranked.auditId,
            issueType: ranked.issueType,
            pageUrl: ranked.pageUrl,
          })
          .from(ranked)
          .where(lte(ranked.n, PAGES_PER_ISSUE));
      }),
    );
    return rows.flat();
  },

  /** Every distinct page of one audit with the issue, in url order. */
  listAffectedPages(projectId: string, auditId: string, issueType: string) {
    return db
      .selectDistinct({ pageUrl: auditIssues.pageUrl })
      .from(auditIssues)
      .innerJoin(audits, eq(audits.id, auditIssues.auditId))
      .where(
        and(
          inProjectAudits(projectId, [auditId]),
          eq(auditIssues.issueType, issueType),
        ),
      )
      .orderBy(asc(auditIssues.pageUrl));
  },

  /** The distinct fetch outcomes of each audit's crawled pages. */
  async listFetchOutcomes(projectId: string, auditIds: string[]) {
    const rows = await Promise.all(
      chunk(auditIds, IDS_PER_STATEMENT).map((part) =>
        db
          .select({
            auditId: auditPages.auditId,
            fetchClass: auditPages.fetchClass,
            statusCode: auditPages.statusCode,
          })
          .from(auditPages)
          .innerJoin(audits, eq(audits.id, auditPages.auditId))
          .where(inProjectAudits(projectId, part))
          .groupBy(
            auditPages.auditId,
            auditPages.fetchClass,
            auditPages.statusCode,
          ),
      ),
    );
    return rows.flat();
  },

  /** Only crawled pages that redirect or point their canonical elsewhere. */
  async listUrlMoves(projectId: string, auditIds: string[]) {
    const rows = await Promise.all(
      chunk(auditIds, IDS_PER_STATEMENT).map((part) =>
        db
          .select({
            url: auditPages.url,
            redirectUrl: auditPages.redirectUrl,
            canonicalUrl: auditPages.canonicalUrl,
          })
          .from(auditPages)
          .innerJoin(audits, eq(audits.id, auditPages.auditId))
          .where(
            and(
              inProjectAudits(projectId, part),
              or(
                isNotNull(auditPages.redirectUrl),
                and(
                  isNotNull(auditPages.canonicalUrl),
                  ne(auditPages.canonicalUrl, auditPages.url),
                ),
              ),
            ),
          ),
      ),
    );
    return rows.flat();
  },
};
