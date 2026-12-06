/**
 * The website audit's pages part: every indexable page's content structure,
 * 100 rows a call, problems first. Too long to share a part with the other
 * details under the AI Agent's tool-output limit.
 */
import { listArticleCandidatePages } from "@/server/features/audit/repositories/auditResultsQueries";
import { STRUCTURE_FIXES } from "@/shared/website-audit-fixes";
import {
  WEBSITE_AUDIT_PAGES_PER_CALL,
  type WebsiteAuditPages,
} from "@/types/schemas/websiteAuditContent";
import { readHeadingSkipUrls } from "./contentSummary";
import { buildContentStructure } from "./contentStructure";
import { resolveAuditRun } from "./websiteAuditDigest";

/** While the crawl or the readiness check runs it returns only progress and reads no pages. */
export async function getPagesPart(input: {
  projectId: string;
  organizationId: string;
  siteAuditId?: string;
  readinessAuditId?: string;
  offset: number;
}): Promise<WebsiteAuditPages> {
  const run = await resolveAuditRun(input);
  const base = {
    ...run.base,
    progress: run.progress,
    fixes: STRUCTURE_FIXES,
    offset: input.offset,
  };
  if (run.running) {
    return {
      ...base,
      state: "running",
      structure: null,
      total: 0,
      nextOffset: null,
      items: [],
    };
  }

  const { siteAuditId } = run.base;
  const [pages, headingSkipUrls] = await Promise.all([
    listArticleCandidatePages(siteAuditId),
    readHeadingSkipUrls(siteAuditId),
  ]);
  const { counts, rows } = buildContentStructure(pages, headingSkipUrls);
  const end = input.offset + WEBSITE_AUDIT_PAGES_PER_CALL;
  return {
    ...base,
    state: "ready",
    structure: counts,
    total: rows.length,
    nextOffset: end < rows.length ? end : null,
    items: rows.slice(input.offset, end),
  };
}
