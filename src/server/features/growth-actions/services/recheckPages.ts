import { sortBy } from "remeda";
import type { growthActionTargets } from "@/db/schema";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type { StoredSource } from "@/server/features/growth-actions/types";
import { ReadinessRepository } from "@/server/features/readiness/repositories/ReadinessRepository";
import {
  buildCrawledPage,
  parseLinkHeaderCanonical,
} from "@/server/lib/audit/crawled-page";
import { MAX_HTML_BYTES } from "@/server/lib/audit/html-response";
import { runPageReporters } from "@/server/lib/audit/issues/page-reporters";
import { parseAuditConfig } from "@/server/lib/audit/types";
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import { checkReadinessHtml } from "@/server/lib/readiness/checkHtml";
import { fetchReadinessPage } from "@/server/lib/readiness/fetchPage";
import { actionUrlKey } from "@/shared/action-keys";
import { getIssueDescriptor, type AuditIssueType } from "@/shared/audit-issues";
import {
  READINESS_CHECKS,
  type ReadinessCheck,
} from "@/types/schemas/readiness";
import { auditHost } from "./auditFindings";

type StoredTarget = typeof growthActionTargets.$inferSelect;

const MAX_RECHECK_PAGES = 50;
const READINESS_RESULT_LIMIT = 500;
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

type RecheckIssueType = AuditIssueType | `readiness-${ReadinessCheck}`;

type RecheckScope = {
  /** Null when only a readiness signal is behind the action. */
  auditId: string | null;
  issueType: RecheckIssueType;
  /** When the newest readiness result was found; null for an audit, which never changes. */
  foundAt: string | null;
  /** Every affected page, also when there are too many. */
  urls: string[];
  canRecheck: boolean;
};

type PageVerdict =
  | { url: string; result: "detected" | "clear" }
  | { url: string; result: "unreadable"; reason: string };

function isAuditIssueType(value: string): value is AuditIssueType {
  return getIssueDescriptor(value) !== null;
}

/**
 * The pages behind a technical action; null when neither an audit nor a
 * readiness signal is left behind it.
 */
export async function readRecheckScope(
  projectId: string,
  sources: StoredSource[],
  targets: StoredTarget[],
): Promise<RecheckScope | null> {
  const newestFirst = sortBy(sources, [(row) => row.lastSeenAt, "desc"]);
  const source = newestFirst.find(
    (row) => row.kind === "audit_issue" && row.auditId !== null,
  );
  if (!source) return readReadinessScope(projectId, newestFirst, targets);
  if (!source.auditId || !source.issueType) return null;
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
    foundAt: null,
    urls: pages.map((page) => page.pageUrl),
    canRecheck:
      RECHECKABLE_ISSUE_TYPES.has(issueType) &&
      pages.length > 0 &&
      pages.length <= MAX_RECHECK_PAGES &&
      config !== null &&
      !config.renderJavaScript,
  };
}

/** The pages behind a `signal:readiness:<check>:<host>` source. */
async function readReadinessScope(
  projectId: string,
  sources: StoredSource[],
  targets: StoredTarget[],
): Promise<RecheckScope | null> {
  const key = sources
    .map((source) => source.sourceKey.split(":"))
    .find(([signal, kind]) => signal === "signal" && kind === "readiness");
  const check = READINESS_CHECKS.find((name) => name === key?.[2]);
  const host = key?.slice(3).join(":");
  if (!check || !host) return null;

  const listed = await ReadinessRepository.listLatestCheckedResults(
    projectId,
    READINESS_RESULT_LIMIT,
  );
  const results = listed
    .filter((result) => auditHost(result.url) === host)
    .map(({ url, checkedAt, checks }) => ({
      url,
      checkedAt,
      outcome: checks.find((row) => row.check === check)?.outcome,
    }));
  const failing = results.filter((result) => result.outcome === "fail");
  // A page of the action that the last check could not judge is not solved.
  const judged = new Set(
    results
      .filter(({ outcome }) => outcome === "fail" || outcome === "pass")
      .map((result) => actionUrlKey(result.url)),
  );
  const unjudged = targets.flatMap(({ kind, url }) =>
    kind === "page" &&
    url &&
    auditHost(url) === host &&
    !judged.has(actionUrlKey(url))
      ? url
      : [],
  );
  const urls = [...failing.map((result) => result.url), ...unjudged];
  return {
    auditId: null,
    issueType: `readiness-${check}`,
    foundAt: sortBy(failing, (row) => row.checkedAt).at(-1)?.checkedAt ?? null,
    urls,
    canRecheck:
      // A robots.txt that does not load reads like one that allows everything.
      check !== "crawl" &&
      listed.length < READINESS_RESULT_LIMIT &&
      urls.length > 0 &&
      urls.length <= MAX_RECHECK_PAGES,
  };
}

// A cut-off page fills the limit, minus a byte order mark that decoding drops.
const isCutOff = (html: string) =>
  new TextEncoder().encode(html).length >= MAX_HTML_BYTES - 3;

/**
 * Fetches one page and judges it with the rules of the site audit or the
 * readiness check that found the issue. Never renders a page.
 */
export async function checkPageForIssue(
  url: string,
  issueType: RecheckIssueType,
  languageCode: string,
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
  if (isCutOff(fetched.html)) {
    return {
      url,
      result: "unreadable",
      reason: "The page is too large to read in full.",
    };
  }

  const needsJavaScript = {
    url,
    result: "unreadable",
    reason: "The page needs JavaScript to show its content.",
  } as const;
  const check = READINESS_CHECKS.find(
    (name) => issueType === `readiness-${name}`,
  );
  if (check) {
    const judged = await checkReadinessHtml(fetched, languageCode);
    if (judged === "shell") return needsJavaScript;
    const outcome = judged.checks.find((row) => row.check === check)?.outcome;
    if (outcome === "pass") return { url, result: "clear" };
    if (outcome === "fail") return { url, result: "detected" };
    return {
      url,
      result: "unreadable",
      reason: "The check does not apply to what the page shows now.",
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
    return needsJavaScript;
  }
  const detected = runPageReporters(page).some(
    (issue) => issue.issueType === issueType,
  );
  return { url, result: detected ? "detected" : "clear" };
}
