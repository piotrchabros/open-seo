import { getAuditScratchpad } from "@/server/features/audit/AuditScratchpad";
import { AuditRepository } from "@/server/features/audit/repositories/AuditRepository";
import type { DetectedIssue } from "@/server/lib/audit/issues/page-reporters";
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import type { CrawlPhaseResult } from "@/server/workflows/siteAuditWorkflowCrawl";

/**
 * The finalize checks that need link edges run as SQL inside the audit's
 * scratchpad DO; map their rows onto DetectedIssue and store each page's
 * inbound link count.
 */
export async function runScratchpadLinkChecks(
  auditId: string,
  startUrl: string,
  crawl: CrawlPhaseResult,
): Promise<DetectedIssue[]> {
  const scratchpad = getAuditScratchpad(auditId);
  const { brokenLinks, redirectLinks, orphanPages, inboundCounts } =
    await scratchpad.runFinalizeChecks({
      // Page rows store normalized URLs; normalize the start URL the same way
      // so the orphan exclusion matches.
      startUrl: normalizeUrl(startUrl) ?? startUrl,
      // Orphan detection only makes sense when the crawl wasn't truncated.
      crawlCompleted: crawl.completed,
    });

  if (inboundCounts)
    await AuditRepository.setInboundLinkCounts(auditId, inboundCounts);

  return [
    ...brokenLinks.map((row) => ({
      issueType: "broken-internal-link" as const,
      pageId: row.sourcePageId,
      pageUrl: row.sourceUrl,
      dedupeKey: row.targetUrl,
      details: { targetUrl: row.targetUrl, targetStatus: row.targetStatus },
    })),
    ...redirectLinks.map((row) => ({
      issueType: "internal-link-to-redirect" as const,
      pageId: row.sourcePageId,
      pageUrl: row.sourceUrl,
      dedupeKey: row.targetUrl,
      details: { targetUrl: row.targetUrl, targetStatus: row.targetStatus },
    })),
    ...orphanPages.map((row) => ({
      issueType: "orphan-page" as const,
      pageId: row.pageId,
      pageUrl: row.url,
    })),
  ];
}
