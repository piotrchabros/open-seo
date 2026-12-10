/**
 * Reads behind the audit results page and the MCP audit tools. An audit can hold 10,000 pages and
 * tens of thousands of issues, so nothing here loads every row: the summary
 * is aggregates, and pages and issues come one page at a time.
 * Lives beside AuditRepository (like auditSummaryQueries) to keep that file
 * under the file-size limit.
 */
import { containsText } from "@/db/containsText";
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  isNull,
  lt,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { db } from "@/db";
import { auditIssues, auditLighthouseResults, auditPages } from "@/db/schema";
import type { z } from "zod";
import type { getAuditPagesSchema } from "@/types/schemas/audit";

type AuditPagesParams = Omit<
  z.output<typeof getAuditPagesSchema>,
  "projectId" | "auditId"
> & {
  /** MCP filters: an exact status code, and a URL-only substring. */
  statusCode?: number;
  urlContains?: string;
};

// Enough pages to tell which host most of the site lives on.
const HOST_SAMPLE_SIZE = 1_000;

/** Issue counts per type and stored severity. */
export function getAuditIssueGroups(auditId: string) {
  return db
    .select({
      issueType: auditIssues.issueType,
      severity: auditIssues.severity,
      count: count(),
    })
    .from(auditIssues)
    .where(eq(auditIssues.auditId, auditId))
    .groupBy(auditIssues.issueType, auditIssues.severity);
}

/** At most 20 rows (10 sampled pages, mobile + desktop). */
export function listAuditLighthouseResults(auditId: string) {
  return db
    .select({
      ...getTableColumns(auditLighthouseResults),
      pageUrl: auditPages.url,
    })
    .from(auditLighthouseResults)
    .leftJoin(auditPages, eq(auditPages.id, auditLighthouseResults.pageId))
    .where(eq(auditLighthouseResults.auditId, auditId));
}

export async function getAuditResultsSummary(auditId: string) {
  const [issueGroups, fetchClassRows, lighthouse, okPageUrls] =
    await Promise.all([
      getAuditIssueGroups(auditId),
      db
        .select({
          fetchClass: auditPages.fetchClass,
          count: count(),
          totalResponseMs:
            sql<number>`coalesce(sum(${auditPages.responseTimeMs}), 0)`.mapWith(
              Number,
            ),
        })
        .from(auditPages)
        .where(eq(auditPages.auditId, auditId))
        .groupBy(auditPages.fetchClass),
      listAuditLighthouseResults(auditId),
      db
        .select({ url: auditPages.url })
        .from(auditPages)
        .where(
          and(
            eq(auditPages.auditId, auditId),
            gte(auditPages.statusCode, 200),
            lt(auditPages.statusCode, 300),
          ),
        )
        .limit(HOST_SAMPLE_SIZE),
    ]);

  return { issueGroups, fetchClassRows, lighthouse, okPageUrls };
}

function buildPagesWhere(auditId: string, params: AuditPagesParams) {
  const clauses: (SQL | undefined)[] = [eq(auditPages.auditId, auditId)];
  const query = params.query;
  if (query) {
    clauses.push(
      or(
        containsText(auditPages.url, query),
        containsText(auditPages.title, query),
        containsText(auditPages.metaDescription, query),
      ),
    );
  }
  if (params.urlContains) {
    clauses.push(containsText(auditPages.url, params.urlContains));
  }
  if (params.statusCode !== undefined) {
    clauses.push(eq(auditPages.statusCode, params.statusCode));
  }
  if (params.status === "missing") clauses.push(isNull(auditPages.statusCode));
  if (params.status === "ok") {
    clauses.push(
      gte(auditPages.statusCode, 200),
      lt(auditPages.statusCode, 300),
    );
  }
  if (params.status === "redirect") {
    clauses.push(
      gte(auditPages.statusCode, 300),
      lt(auditPages.statusCode, 400),
    );
  }
  if (params.status === "error") clauses.push(gte(auditPages.statusCode, 400));
  if (params.fetchClass !== "all") {
    clauses.push(eq(auditPages.fetchClass, params.fetchClass));
  }
  // A bound excludes pages with no value, like the old client-side filter.
  if (params.minWords != null) {
    clauses.push(gte(auditPages.wordCount, params.minWords));
  }
  if (params.maxWords != null) {
    clauses.push(lte(auditPages.wordCount, params.maxWords));
  }
  if (params.minResponseMs != null) {
    clauses.push(gte(auditPages.responseTimeMs, params.minResponseMs));
  }
  if (params.maxResponseMs != null) {
    clauses.push(lte(auditPages.responseTimeMs, params.maxResponseMs));
  }
  if (params.missingAlt === "yes") {
    clauses.push(sql`${auditPages.imagesMissingAlt} > 0`);
  }
  if (params.missingAlt === "no") {
    clauses.push(sql`${auditPages.imagesMissingAlt} <= 0`);
  }
  return and(...clauses);
}

// Blank values sort last in both directions, as the table did client-side.
function buildPagesOrderBy(params: AuditPagesParams): SQL[] {
  const direction = params.order === "desc" ? desc : asc;
  const nullableLast = (column: AnyColumn) => [
    sql`${column} is null`,
    direction(column),
  ];
  const sortKeys: Record<AuditPagesParams["sort"], SQL[]> = {
    url: [direction(auditPages.url)],
    statusCode: nullableLast(auditPages.statusCode),
    title: [
      sql`coalesce(${auditPages.title}, '') = ''`,
      direction(auditPages.title),
    ],
    h1Count: [direction(auditPages.h1Count)],
    wordCount: [direction(auditPages.wordCount)],
    images: [
      direction(auditPages.imagesMissingAlt),
      direction(auditPages.imagesTotal),
    ],
    responseTimeMs: nullableLast(auditPages.responseTimeMs),
  };
  // The id tiebreak keeps rows from repeating or vanishing across pages.
  return [...sortKeys[params.sort], asc(auditPages.id)];
}

export async function listAuditPages(
  auditId: string,
  params: AuditPagesParams,
) {
  const where = buildPagesWhere(auditId, params);
  const [rows, totals] = await Promise.all([
    db
      .select({
        id: auditPages.id,
        url: auditPages.url,
        statusCode: auditPages.statusCode,
        redirectUrl: auditPages.redirectUrl,
        title: auditPages.title,
        metaDescription: auditPages.metaDescription,
        h1Count: auditPages.h1Count,
        wordCount: auditPages.wordCount,
        imagesTotal: auditPages.imagesTotal,
        imagesMissingAlt: auditPages.imagesMissingAlt,
        fetchClass: auditPages.fetchClass,
        responseTimeMs: auditPages.responseTimeMs,
        isIndexable: auditPages.isIndexable,
        crawlDepth: auditPages.crawlDepth,
        inSitemap: auditPages.inSitemap,
        internalLinkCount: auditPages.internalLinkCount,
        // Only a flagged page shows its blank title as "missing": a 200 that
        // isn't HTML (robots.txt) legitimately has none.
        // Table-qualified by hand: Drizzle writes columns unqualified in a
        // one-table select, which would bind both sides to audit_issues.
        missingTitle: sql<boolean>`exists (
          select 1 from audit_issues
          where audit_issues.page_id = audit_pages.id
          and audit_issues.issue_type = 'missing-title'
        )`.mapWith(Boolean),
      })
      .from(auditPages)
      .where(where)
      .orderBy(...buildPagesOrderBy(params))
      .limit(params.pageSize)
      .offset((params.page - 1) * params.pageSize),
    db.select({ total: count() }).from(auditPages).where(where),
  ]);
  return { rows, totalCount: totals[0]?.total ?? 0 };
}

export async function listAuditIssues(
  auditId: string,
  params: {
    issueType?: string;
    severity?: "critical" | "warning" | "info";
    page: number;
    pageSize: number;
  },
) {
  return (
    db
      .select({
        id: auditIssues.id,
        pageUrl: auditIssues.pageUrl,
        issueType: auditIssues.issueType,
        severity: auditIssues.severity,
        detailsJson: auditIssues.detailsJson,
      })
      .from(auditIssues)
      .where(
        and(
          eq(auditIssues.auditId, auditId),
          params.issueType
            ? eq(auditIssues.issueType, params.issueType)
            : undefined,
          params.severity
            ? eq(auditIssues.severity, params.severity)
            : undefined,
        ),
      )
      // Severity first, so a cut-off list drops info rows, never critical ones.
      .orderBy(
        sql`case ${auditIssues.severity} when 'critical' then 0 when 'warning' then 1 else 2 end`,
        asc(auditIssues.issueType),
        asc(auditIssues.pageUrl),
        asc(auditIssues.id),
      )
      .limit(params.pageSize)
      .offset((params.page - 1) * params.pageSize)
  );
}

const okPage = (auditId: string) =>
  and(
    eq(auditPages.auditId, auditId),
    gte(auditPages.statusCode, 200),
    lt(auditPages.statusCode, 300),
  );

/** Pages per HTTP status class; a null status means no response at all. */
export function countPagesByStatusClass(auditId: string) {
  const statusClass = sql<
    "ok" | "redirect" | "clientError" | "serverError" | "unreachable"
  >`case
    when ${auditPages.statusCode} is null then 'unreachable'
    when ${auditPages.statusCode} < 300 then 'ok'
    when ${auditPages.statusCode} < 400 then 'redirect'
    when ${auditPages.statusCode} < 500 then 'clientError'
    else 'serverError' end`;
  return db
    .select({ statusClass, count: count() })
    .from(auditPages)
    .where(eq(auditPages.auditId, auditId))
    .groupBy(statusClass);
}

/** 2xx pages, and how many of them carry structured data. */
export async function countStructuredDataPages(auditId: string) {
  const [okRows, structuredRows] = await Promise.all([
    db.select({ total: count() }).from(auditPages).where(okPage(auditId)),
    db
      .select({ total: count() })
      .from(auditPages)
      .where(and(okPage(auditId), eq(auditPages.hasStructuredData, true))),
  ]);
  return {
    withStructuredData: structuredRows[0]?.total ?? 0,
    okPages: okRows[0]?.total ?? 0,
  };
}

// The website audit rates at most this many pages' content.
const CONTENT_PAGES_LIMIT = 2_000;

/**
 * 2xx indexable pages, with the fields the article classifier, the content
 * rating and the content-structure check read. At most 2,000.
 */
export function listArticleCandidatePages(auditId: string) {
  return db
    .select({
      url: auditPages.url,
      title: auditPages.title,
      metaDescription: auditPages.metaDescription,
      wordCount: auditPages.wordCount,
      h1Count: auditPages.h1Count,
      h2Count: auditPages.h2Count,
      h3Count: auditPages.h3Count,
      h1Text: auditPages.h1Text,
      hasFaqSection: auditPages.hasFaqSection,
      hasFaqSchema: auditPages.hasFaqSchema,
      crawlDepth: auditPages.crawlDepth,
      statusCode: auditPages.statusCode,
      isIndexable: auditPages.isIndexable,
      internalLinkCount: auditPages.internalLinkCount,
      contentLinkCount: auditPages.contentLinkCount,
      questionCount: auditPages.questionCount,
    })
    .from(auditPages)
    .where(and(okPage(auditId), eq(auditPages.isIndexable, true)))
    .orderBy(asc(auditPages.url))
    .limit(CONTENT_PAGES_LIMIT);
}

/**
 * 2xx indexable pages with the fields the internal-linking and
 * cannibalization checks read. At most 2,000, like the content pages.
 */
export function listLinkedPages(auditId: string) {
  return db
    .select({
      url: auditPages.url,
      title: auditPages.title,
      h1Text: auditPages.h1Text,
      canonicalUrl: auditPages.canonicalUrl,
      crawlDepth: auditPages.crawlDepth,
      inboundLinkCount: auditPages.inboundLinkCount,
    })
    .from(auditPages)
    .where(and(okPage(auditId), eq(auditPages.isIndexable, true)))
    .orderBy(asc(auditPages.url))
    .limit(CONTENT_PAGES_LIMIT);
}

/** Images without an alt attribute across the audit's 2xx pages. */
export async function sumImagesMissingAlt(
  auditId: string,
): Promise<{ images: number; pages: number }> {
  const [row] = await db
    .select({
      images:
        sql<number>`coalesce(sum(${auditPages.imagesMissingAlt}), 0)`.mapWith(
          Number,
        ),
      pages:
        sql<number>`coalesce(sum(case when ${auditPages.imagesMissingAlt} > 0 then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
    })
    .from(auditPages)
    .where(okPage(auditId));
  return { images: row?.images ?? 0, pages: row?.pages ?? 0 };
}
