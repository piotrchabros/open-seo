/**
 * The website audit's read side: one digest of the crawl, Lighthouse, AI
 * readiness and a checked sample of articles, sized for an agent to write a
 * report from. Every read is scoped to the project before any page row is
 * touched.
 */
import { sort, sortBy } from "remeda";
import { AuditRepository } from "@/server/features/audit/repositories/AuditRepository";
import {
  countPagesByStatusClass,
  countStructuredDataPages,
  listArticleCandidatePages,
} from "@/server/features/audit/repositories/auditResultsQueries";
import { AuditResultsService } from "@/server/features/audit/services/AuditResultsService";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { AppError } from "@/server/lib/errors";
import {
  CRAWL_STOP_ISSUE_TYPES,
  getIssueDescriptor,
  ISSUE_SEVERITY_ORDER,
} from "@/shared/audit-issues";
import { AuditStatus } from "@/shared/audit-status";
import type { RuleId } from "@/shared/article-check";
import {
  READINESS_CHECK_LABELS,
  READINESS_CHECKS,
  type ReadinessAuditDetail,
} from "@/types/schemas/readiness";
import {
  WEBSITE_AUDIT_ARTICLE_SAMPLE,
  type CwvSummary,
  type WebsiteAuditDigest,
} from "@/types/schemas/websiteAudit";
import type { WebsiteSecurity } from "@/types/schemas/websiteAuditSecurity";
import {
  checkArticleSample,
  classifyArticlePages,
  EXCLUDED_ARTICLE_RULES,
} from "./articleSample";
import { rateContentPages } from "./contentRating";

// Enough for the report's top-15 table without filling the agent's output cap.
const MAX_ISSUES = 20;
const MAX_FIXES = 12;
const MAX_SECTIONS = 5;
const SLOWEST_PAGES = 5;
const severityOrder: Record<string, number> = ISSUE_SEVERITY_ORDER;

type LighthouseRow = Awaited<
  ReturnType<typeof AuditResultsService.getSummary>
>["lighthouse"][number];

function median(values: (number | null)[], digits = 0): number | null {
  const sorted = sort(
    values.filter((value): value is number => value !== null),
    (a, b) => a - b,
  );
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function summarizeCwv(rows: LighthouseRow[]): CwvSummary | null {
  if (rows.length === 0) return null;
  return {
    performanceMedian: median(rows.map((row) => row.performanceScore)),
    accessibilityMedian: median(rows.map((row) => row.accessibilityScore)),
    seoMedian: median(rows.map((row) => row.seoScore)),
    bestPracticesMedian: median(rows.map((row) => row.bestPracticesScore)),
    lcpMsMedian: median(rows.map((row) => row.lcpMs)),
    clsMedian: median(
      rows.map((row) => row.cls),
      3,
    ),
    inpMsMedian: median(rows.map((row) => row.inpMs)),
    ttfbMsMedian: median(rows.map((row) => row.ttfbMs)),
  };
}

function summarizePerformance(
  lighthouse: LighthouseRow[],
): WebsiteAuditDigest["performance"] {
  const tested = lighthouse.filter((row) => !row.errorMessage);
  if (tested.length === 0) return null;
  return {
    pagesTested: new Set(tested.map((row) => row.pageId)).size,
    mobile: summarizeCwv(tested.filter((row) => row.strategy === "mobile")),
    desktop: summarizeCwv(tested.filter((row) => row.strategy === "desktop")),
    slowestPages: sortBy(
      tested.filter((row) => row.performanceScore !== null),
      (row) => row.performanceScore ?? 0,
    )
      .slice(0, SLOWEST_PAGES)
      .map((row) => ({
        url: row.pageUrl ?? "",
        strategy: row.strategy,
        performanceScore: row.performanceScore,
        lcpMs: row.lcpMs,
      })),
  };
}

function summarizeReadiness(
  detail: ReadinessAuditDetail,
): NonNullable<WebsiteAuditDigest["aiReadiness"]> {
  const checked = detail.results.filter(
    (result) => result.status === "checked",
  );
  const checks = READINESS_CHECKS.map((check) => {
    const counts = { pass: 0, fail: 0, na: 0 };
    for (const result of checked) {
      const outcome = result.checks[check];
      if (outcome) counts[outcome] += 1;
    }
    return { check, label: READINESS_CHECK_LABELS[check], ...counts };
  });
  // The same fix text repeats on every page that fails the check.
  const fixes = new Map<
    string,
    NonNullable<WebsiteAuditDigest["aiReadiness"]>["fixes"][number]
  >();
  for (const result of checked) {
    for (const fix of result.fixes) {
      const key = `${fix.check}\n${fix.text}`;
      const entry = fixes.get(key);
      if (entry) entry.urls.push(result.url);
      else
        fixes.set(key, {
          check: fix.check,
          label: READINESS_CHECK_LABELS[fix.check],
          text: fix.text,
          urls: [result.url],
        });
    }
  }
  const { audit } = detail;
  return {
    status: audit.status,
    urlCount: audit.urlCount,
    checkedCount: audit.checkedCount,
    unreachableCount: audit.unreachableCount,
    passed: audit.passed,
    applicable: audit.applicable,
    checks,
    fixes: Array.from(fixes.values()).slice(0, MAX_FIXES),
  };
}

function sectionOf(url: string) {
  try {
    const first = new URL(url).pathname.split("/").filter(Boolean)[0];
    return first ? `/${first}/` : "/";
  } catch {
    return "/";
  }
}

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

async function summarizeContent(
  siteAuditId: string,
  startUrl: string,
  language: string,
): Promise<NonNullable<WebsiteAuditDigest["content"]>> {
  const candidates = await listArticleCandidatePages(siteAuditId);
  const articles = classifyArticlePages(candidates);
  const { rated, good, average, poor } = rateContentPages(candidates);
  const sections = new Map<string, number>();
  for (const article of articles) {
    const section = sectionOf(article.url);
    sections.set(section, (sections.get(section) ?? 0) + 1);
  }
  // The most prominent articles first: fewest clicks from the start page.
  const sample = sortBy(articles, (article) => article.crawlDepth ?? Infinity, [
    (article) => article.wordCount,
    "desc",
  ]).slice(0, WEBSITE_AUDIT_ARTICLE_SAMPLE);
  const checked = await checkArticleSample(
    sample,
    language,
    hostnameOf(startUrl),
  );

  const issueCounts = new Map<RuleId, number>();
  for (const article of checked) {
    for (const rule of article.failing) {
      issueCounts.set(rule.id, (issueCounts.get(rule.id) ?? 0) + 1);
    }
  }
  return {
    articlesDetected: articles.length,
    sections: sortBy(
      Array.from(sections, ([pathPrefix, pages]) => ({ pathPrefix, pages })),
      [(section) => section.pages, "desc"],
    ).slice(0, MAX_SECTIONS),
    avgArticleWords:
      articles.length > 0
        ? Math.round(
            articles.reduce((sum, article) => sum + article.wordCount, 0) /
              articles.length,
          )
        : null,
    checked,
    commonIssues: sortBy(
      Array.from(issueCounts, ([id, count]) => ({ id, articles: count })),
      [(issue) => issue.articles, "desc"],
    ),
    excludedRules: EXCLUDED_ARTICLE_RULES,
    rating: { rated, good, average, poor },
  };
}

/** Crawl issue types, most severe and most frequent first; at most 20. */
export function rankIssues(
  issueGroups: { issueType: string; severity: string; count: number }[],
): WebsiteAuditDigest["issues"] {
  return sortBy(
    issueGroups.map((group) => {
      const descriptor = getIssueDescriptor(group.issueType);
      return {
        type: group.issueType,
        label: descriptor?.title ?? group.issueType,
        severity: group.severity,
        count: group.count,
        howToFix: descriptor?.howToFix ?? "",
      };
    }),
    (issue) => severityOrder[issue.severity] ?? 3,
    [(issue) => issue.count, "desc"],
  ).slice(0, MAX_ISSUES);
}

type AuditRunInput = {
  projectId: string;
  organizationId: string;
  siteAuditId?: string;
  readinessAuditId?: string;
};

/**
 * Resolves the crawl and readiness check a website audit read covers, scoped
 * to the project, and says whether either still runs. Each id defaults to the
 * project's latest run.
 */
export async function resolveAuditRun(input: AuditRunInput) {
  const { projectId } = input;
  const siteAuditId =
    input.siteAuditId ??
    (await AuditRepository.getLatestAuditForProject(projectId))?.id;
  if (!siteAuditId) {
    throw new AppError("NOT_FOUND", "No site audit found in this project.");
  }
  // Both reads check the id belongs to the project.
  const [status, readiness] = await Promise.all([
    AuditService.getStatus(siteAuditId, projectId),
    ReadinessService.getAudit({
      projectId,
      organizationId: input.organizationId,
      auditId: input.readinessAuditId,
    }),
  ]);

  const crawlRunning = status.status === AuditStatus.Running;
  const readinessRunning =
    readiness?.audit.status === "queued" ||
    readiness?.audit.status === "running";
  const base = {
    siteAuditId,
    readinessAuditId: readiness?.audit.id ?? null,
    url: status.startUrl,
  };
  const lighthouse =
    status.lighthouseTotal > 0
      ? `, Lighthouse ${status.lighthouseCompleted + status.lighthouseFailed}/${status.lighthouseTotal}`
      : "";
  const progress = [
    crawlRunning
      ? `Crawl ${status.currentPhase ?? "running"}: ${status.pagesCrawled}/${status.pagesTotal} pages${lighthouse}.`
      : null,
    readinessRunning && readiness
      ? `AI readiness: ${readiness.audit.checkedCount + readiness.audit.unreachableCount}/${readiness.audit.urlCount} URLs.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  const running = crawlRunning || readinessRunning;
  return {
    base,
    status,
    readiness,
    running,
    progress: running ? progress : null,
  };
}

/**
 * Reads a website audit. While the crawl or the readiness check runs it
 * returns only progress, so polling never fetches articles; once both have
 * settled it returns the full digest. Each id defaults to the project's
 * latest run. `record` carries the stored website audit's start data when the
 * caller resolved one.
 */
export async function getDigest(
  input: AuditRunInput & {
    language: string;
    record?: {
      websiteAuditId: string;
      security: WebsiteSecurity | null;
      errors: WebsiteAuditDigest["errors"];
    };
  },
): Promise<WebsiteAuditDigest> {
  const { projectId } = input;
  const run = await resolveAuditRun(input);
  const { status, readiness } = run;
  const { siteAuditId } = run.base;
  const base = {
    websiteAuditId: input.record?.websiteAuditId ?? null,
    ...run.base,
    security: input.record?.security ?? null,
    errors: input.record?.errors ?? [],
  };
  if (run.running) {
    return {
      ...base,
      state: "running",
      progress: run.progress,
      crawl: null,
      issues: [],
      performance: null,
      aiReadiness: null,
      content: null,
    };
  }

  const [summary, byStatusRows, structuredData] = await Promise.all([
    AuditResultsService.getSummary(siteAuditId, projectId),
    countPagesByStatusClass(siteAuditId),
    countStructuredDataPages(siteAuditId),
  ]);
  const byStatus = {
    ok: 0,
    redirect: 0,
    clientError: 0,
    serverError: 0,
    unreachable: 0,
  };
  for (const row of byStatusRows) byStatus[row.statusClass] = row.count;
  const crawlStop =
    summary.issueGroups.find((group) =>
      CRAWL_STOP_ISSUE_TYPES.some((type) => type === group.issueType),
    )?.issueType ?? null;

  return {
    ...base,
    state: "ready",
    progress: null,
    crawl: {
      status: status.status,
      pagesCrawled: status.pagesCrawled,
      byStatus,
      avgResponseMs: summary.pageCount > 0 ? summary.averageResponseMs : null,
      crawlStop,
      structuredData: {
        pages: structuredData.withStructuredData,
        of: structuredData.okPages,
      },
    },
    issues: rankIssues(summary.issueGroups),
    performance: summarizePerformance(summary.lighthouse),
    aiReadiness: readiness ? summarizeReadiness(readiness) : null,
    content:
      byStatus.ok > 0
        ? await summarizeContent(siteAuditId, status.startUrl, input.language)
        : null,
  };
}
