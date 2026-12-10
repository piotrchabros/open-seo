/**
 * The website audit's architecture part: internal links between the crawled
 * pages and the pages that compete for the same search phrases. Read from the
 * stored crawl and the audit's ranked keywords; costs nothing.
 */
import { listLinkedPages } from "@/server/features/audit/repositories/auditResultsQueries";
import type { WebsiteAuditArchitecture } from "@/types/schemas/websiteAuditArchitecture";
import {
  buildCannibalization,
  buildInternalLinking,
  type RankedRow,
} from "./siteArchitecture";
import { resolveAuditRun } from "./websiteAuditDigest";

/** While the crawl or the readiness check runs it returns only progress and reads no pages. */
export async function getArchitecturePart(input: {
  projectId: string;
  organizationId: string;
  websiteAuditId: string | null;
  siteAuditId?: string;
  readinessAuditId?: string;
  /** Every ranked keyword the audit stored; empty for a plain crawl. */
  rankedKeywords: RankedRow[];
}): Promise<WebsiteAuditArchitecture> {
  const run = await resolveAuditRun(input);
  const base = {
    websiteAuditId: input.websiteAuditId,
    siteAuditId: run.base.siteAuditId,
    url: run.base.url,
  };
  if (run.running)
    return {
      ...base,
      state: "running",
      progress: run.progress,
      internalLinking: null,
      cannibalization: null,
    };
  const pages = await listLinkedPages(run.base.siteAuditId);
  return {
    ...base,
    state: "ready",
    progress: null,
    internalLinking: buildInternalLinking(
      pages,
      input.rankedKeywords,
      run.base.url,
    ),
    cannibalization: buildCannibalization(pages, input.rankedKeywords),
  };
}
