// Pure: turns the newest completed audit per host into action candidates.
import {
  CRAWL_STOP_ISSUE_TYPES,
  getIssueDescriptor,
  ISSUE_SEVERITY_ORDER,
  type IssueSeverity,
} from "@/shared/audit-issues";
import { actionKeyTechnical, actionUrlKey } from "@/shared/action-keys";
import {
  isOkHtmlPage,
  type SlimPage,
} from "@/server/lib/audit/issues/multipage-checks";
import { parseAuditConfig } from "@/server/lib/audit/types";
import type {
  ActionCandidate,
  CandidateSource,
  CandidateTarget,
  StoredSource,
} from "@/server/features/growth-actions/types";
import type { EffortLevel } from "@/types/schemas/growthActions";

export const MAX_TARGETS = 25;
export const KEY_PAGE_BUSINESS = 0.8;
const SEVERITY_GAP: Record<IssueSeverity, number> = {
  critical: 1,
  warning: 0.6,
  info: 0.25,
};
const SMALL_ISSUE_TYPES = new Set([
  "missing-title",
  "duplicate-title",
  "title-too-long",
  "title-too-short",
  "missing-meta-description",
  "duplicate-meta-description",
  "meta-description-too-long",
  "meta-description-too-short",
  "missing-h1",
  "multiple-h1",
  "heading-order-skip",
  "images-missing-alt",
  "canonical-conflict",
  "canonicalized-page",
]);
const LARGE_ISSUE_TYPES = new Set([
  "server-error",
  "duplicate-content",
  "javascript-rendering-suspected",
  "thin-content",
]);
const crawlStopTypes = new Set<string>(CRAWL_STOP_ISSUE_TYPES);

type AuditInput = {
  id: string;
  startUrl: string;
  completedAt: string;
  config: string | null;
};
type CountRow = {
  auditId: string;
  issueType: string;
  severity: string;
  pages: number;
};
type PageRow = { auditId: string; issueType: string; pageUrl: string };
type FetchRow = { auditId: string } & Pick<
  SlimPage,
  "fetchClass" | "statusCode"
>;

type AuditCandidatesInput = {
  projectId: string;
  /** The newest completed audit per host, already chosen. */
  audits: AuditInput[];
  counts: CountRow[];
  pages: PageRow[];
  /** The distinct fetch outcomes of each audit's pages. */
  fetches: FetchRow[];
  /** Stored sources of kind `audit_issue`. */
  knownSources: StoredSource[];
  /** The stored action's key for a known source key, so keys stay sticky. */
  dedupeKeyOf: (sourceKey: string) => string | undefined;
  /** `actionUrlKey` of every key page. */
  keyPageKeys: Set<string>;
};

/** Lowercase `URL.host` without `www.`, so www and bare host are one host. */
export function auditHost(startUrl: string): string | null {
  try {
    return new URL(startUrl).host.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export const clamp = (n: number) => Math.min(1, Math.max(0, n));

function isSeverity(value: string): value is IssueSeverity {
  return value in ISSUE_SEVERITY_ORDER;
}

function effortOf(issueType: string): EffortLevel {
  if (SMALL_ISSUE_TYPES.has(issueType)) return "small";
  if (LARGE_ISSUE_TYPES.has(issueType)) return "large";
  return "medium";
}

/** The most severe row of a type wins; its pages are summed over rows. */
export function foldCounts(rows: CountRow[]) {
  const byType = new Map<string, { severity: IssueSeverity; pages: number }>();
  for (const row of rows) {
    if (!isSeverity(row.severity)) continue;
    const seen = byType.get(row.issueType);
    if (!seen) {
      byType.set(row.issueType, { severity: row.severity, pages: row.pages });
      continue;
    }
    seen.pages += row.pages;
    if (
      ISSUE_SEVERITY_ORDER[row.severity] < ISSUE_SEVERITY_ORDER[seen.severity]
    ) {
      seen.severity = row.severity;
    }
  }
  return byType;
}

/**
 * The audit read a page and none was withheld from it. `runPageReporters`
 * reports no earlier issue of a page that was refused, failed or answered 5xx.
 */
function readWholeSite(fetches: FetchRow[]): boolean {
  return (
    fetches.some(isOkHtmlPage) &&
    fetches.every(
      (row) => row.fetchClass === "ok" && (row.statusCode ?? 0) < 500,
    )
  );
}

export function auditCandidates(
  input: AuditCandidatesInput,
): ActionCandidate[] {
  const { projectId, knownSources, dedupeKeyOf, keyPageKeys } = input;
  const candidates: ActionCandidate[] = [];

  for (const audit of input.audits) {
    const host = auditHost(audit.startUrl);
    if (!host) continue;
    const present = foldCounts(
      input.counts.filter((row) => row.auditId === audit.id),
    );
    const href = `/p/${projectId}/audit?auditId=${audit.id}`;
    const stored = new Map<string, StoredSource>();
    for (const source of knownSources) {
      if (!source.issueType) continue;
      if (source.sourceKey !== `audit:${source.issueType}:${host}`) continue;
      stored.set(source.issueType, source);
    }

    const build = (
      issueType: string,
      state: CandidateSource["state"],
      severity: IssueSeverity,
      pageCount: number,
      auditId: string,
    ): ActionCandidate | null => {
      const descriptor = getIssueDescriptor(issueType);
      if (!descriptor) return null;
      const sourceKey = `audit:${issueType}:${host}`;
      const label = `${descriptor.title} on ${host}`.slice(0, 300);
      const targets: CandidateTarget[] = [];
      const seen = new Set<string>();
      if (state === "open") {
        for (const row of input.pages) {
          if (row.auditId !== audit.id || row.issueType !== issueType) continue;
          const targetKey = actionUrlKey(row.pageUrl) ?? row.pageUrl;
          if (seen.has(targetKey)) continue;
          seen.add(targetKey);
          targets.push({
            kind: "page",
            targetKey,
            label: row.pageUrl,
            promptId: null,
            url: row.pageUrl,
            keyword: null,
          });
          if (targets.length >= MAX_TARGETS) break;
        }
      }
      const onKeyPage = targets.some((t) => keyPageKeys.has(t.targetKey));
      return {
        dedupeKey:
          dedupeKeyOf(sourceKey) ?? actionKeyTechnical(issueType, host),
        type: "technical",
        theme: "Technical health",
        title: `${descriptor.title} on ${host}`.slice(0, 200),
        reason:
          `${pageCount} ${pageCount === 1 ? "page has" : "pages have"} this issue on ${host}. ${descriptor.explanation}`.slice(
            0,
            2000,
          ),
        steps: descriptor.howToFix.slice(0, 5000),
        effort: effortOf(issueType),
        factors: {
          demand: clamp(Math.log(1 + pageCount) / Math.log(101)),
          gap: SEVERITY_GAP[severity],
          business: onKeyPage ? KEY_PAGE_BUSINESS : null,
        },
        smallSample: false,
        sources: [
          {
            sourceKey,
            kind: "audit_issue",
            state,
            closedAs: null,
            label,
            seenAt: audit.completedAt,
            contentRecommendationId: null,
            schemaRecommendationId: null,
            auditId,
            issueType,
            citedPageId: null,
          },
        ],
        targets,
        evidence: [
          {
            evidenceKey: `finding:${sourceKey}`,
            sourceKey,
            position: 0,
            kind: "finding",
            label,
            valueText: String(pageCount),
            provenance: "measured",
            fromDate: null,
            observedAt: audit.completedAt,
            sampleSize: null,
            engines: null,
            href,
          },
        ],
      };
    };

    // An audit older than what a source last saw gives no verdict on it.
    const stale = (issueType: string) => {
      const source = stored.get(issueType);
      return source !== undefined && audit.completedAt < source.lastSeenAt;
    };

    for (const [issueType, found] of present) {
      if (stale(issueType)) continue;
      const candidate = build(
        issueType,
        "open",
        found.severity,
        found.pages,
        audit.id,
      );
      if (candidate) candidates.push(candidate);
    }

    // A missing issue is resolved only if this audit could have seen it.
    const crawlComplete = !input.counts.some(
      (row) => row.auditId === audit.id && crawlStopTypes.has(row.issueType),
    );
    const config = parseAuditConfig(audit.config);
    const provesAbsence =
      crawlComplete &&
      config !== null &&
      !config.excludePaths?.length &&
      !present.has("javascript-rendering-suspected") &&
      readWholeSite(input.fetches.filter((row) => row.auditId === audit.id));
    if (!provesAbsence) continue;
    for (const [issueType, source] of stored) {
      if (present.has(issueType) || stale(issueType)) continue;
      const severity = getIssueDescriptor(issueType)?.severity;
      if (!severity) continue;
      const candidate = build(
        issueType,
        "resolved",
        severity,
        0,
        source.auditId ?? audit.id,
      );
      if (candidate) candidates.push(candidate);
    }
  }
  return candidates;
}
