import {
  and,
  countDistinct,
  desc,
  eq,
  inArray,
  isNotNull,
  lte,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { auditIssues, auditPages, audits } from "@/db/schema";
import { AuditStatus } from "@/shared/audit-status";

// D1 caps bound parameters at ~100 per statement, so audit id lists are split.
const IDS_PER_STATEMENT = 90;
// Pages kept per (audit, issue type) as the action's targets.
const PAGES_PER_ISSUE = 25;

// Completed audits of the project, narrowed to the requested ids and
// project-scoped, so an id from another project matches nothing.
function inProjectAudits(projectId: string, auditIds: string[]) {
  return and(eq(audits.projectId, projectId), inArray(audits.id, auditIds));
}

/** Reads the growth-action importer needs, each scoped to one project. */
export const GrowthActionImportRepository = {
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
};
