import { sortBy } from "remeda";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type { StoredSource } from "@/server/features/growth-actions/types";
import {
  buildCrawledPage,
  parseLinkHeaderCanonical,
} from "@/server/lib/audit/crawled-page";
import { runPageReporters } from "@/server/lib/audit/issues/page-reporters";
import { parseAuditConfig } from "@/server/lib/audit/types";
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import { fetchReadinessPage } from "@/server/lib/readiness/fetchPage";
import { actionUrlKey } from "@/shared/action-keys";
import { getIssueDescriptor, type AuditIssueType } from "@/shared/audit-issues";

const MAX_RECHECK_PAGES = 50;
// Issues one plain fetch of the page can prove or disprove. The others need
// the whole site, the crawl's load or the crawler-access headers.
const RECHECKABLE_ISSUE_TYPES = new Set<AuditIssueType>([
  "missing-title",
  "title-too-long",
  "title-too-short",
  "missing-meta-description",
  "meta-description-too-long",
  "meta-description-too-short",
  "missing-h1",
  "multiple-h1",
  "heading-order-skip",
  "thin-content",
  "images-missing-alt",
  "no-outgoing-links",
  "noindex-page",
  "canonical-conflict",
  "canonicalized-page",
  "javascript-rendering-suspected",
  "server-error",
  "broken-page",
]);

type RecheckScope = {
  auditId: string;
  issueType: AuditIssueType;
  /** Every affected page of the audit, also when there are too many. */
  urls: string[];
  canRecheck: boolean;
};

type PageVerdict =
  | { url: string; result: "detected" | "clear" }
  | { url: string; result: "unreadable"; reason: string };

function isAuditIssueType(value: string): value is AuditIssueType {
  return getIssueDescriptor(value) !== null;
}

/** The pages behind a technical action; null when no audit is left behind it. */
export async function readRecheckScope(
  projectId: string,
  sources: StoredSource[],
): Promise<RecheckScope | null> {
  const source = sortBy(sources, [(row) => row.lastSeenAt, "desc"]).find(
    (row) => row.kind === "audit_issue" && row.auditId !== null,
  );
  if (!source?.auditId || !source.issueType) return null;
  const { auditId, issueType } = source;
  if (!isAuditIssueType(issueType)) return null;

  const [pages, audits] = await Promise.all([
    GrowthActionImportRepository.listAffectedPages(
      projectId,
      auditId,
      issueType,
    ),
    GrowthActionImportRepository.listCompletedAudits(projectId),
  ]);
  const config = parseAuditConfig(
    audits.find((audit) => audit.id === auditId)?.config ?? null,
  );
  return {
    auditId,
    issueType,
    urls: pages.map((page) => page.pageUrl),
    canRecheck:
      RECHECKABLE_ISSUE_TYPES.has(issueType) &&
      pages.length > 0 &&
      pages.length <= MAX_RECHECK_PAGES &&
      config !== null &&
      !config.renderJavaScript,
  };
}

/** Fetches one page and judges it with the site audit's own rules. */
export async function checkPageForIssue(
  url: string,
  issueType: AuditIssueType,
): Promise<PageVerdict> {
  const isStatusIssue =
    issueType === "server-error" || issueType === "broken-page";
  const fetched = await fetchReadinessPage(url);

  if (!fetched.ok) {
    const { status, error } = fetched;
    if (isStatusIssue && status !== null) {
      if (status < 300) return { url, result: "clear" };
      const found = status >= 500 ? "server-error" : "broken-page";
      if (found === issueType) return { url, result: "detected" };
    }
    return { url, result: "unreadable", reason: error };
  }

  // A redirect that leads nowhere has no content to judge.
  if (fetched.status >= 300) {
    return { url, result: "unreadable", reason: "The redirect is broken." };
  }
  // Any page that loads is a fix, also behind a redirect.
  if (isStatusIssue) return { url, result: "clear" };
  if (actionUrlKey(fetched.finalUrl) !== actionUrlKey(url)) {
    return {
      url,
      result: "unreadable",
      reason: "The page now redirects to another page.",
    };
  }

  // The crawl stores page URLs without tracking params and compares canonicals
  // with that form.
  const pageUrl = normalizeUrl(fetched.finalUrl) ?? fetched.finalUrl;
  const page = await buildCrawledPage({
    url: pageUrl,
    statusCode: fetched.status,
    html: fetched.html,
    // Response time is not re-checkable.
    responseTimeMs: 0,
    xRobotsTag: fetched.xRobotsTag,
    headerCanonicalUrl: parseLinkHeaderCanonical(fetched.linkHeader, pageUrl),
    crawlDepth: null,
    inSitemap: false,
    rateLimited: false,
  });
  if (page.javascriptShell && issueType !== "javascript-rendering-suspected") {
    return {
      url,
      result: "unreadable",
      reason: "The page needs JavaScript to show its content.",
    };
  }
  const detected = runPageReporters(page).some(
    (issue) => issue.issueType === issueType,
  );
  return { url, result: detected ? "detected" : "clear" };
}
