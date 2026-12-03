import { groupBy, sortBy } from "remeda";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { ISSUE_SEVERITY_ORDER } from "@/shared/audit-issues";
import { isStillDetected } from "./actionViews";
import { auditHost, foldCounts } from "./auditFindings";
import { newestPerHost } from "./importFindings";
import { syncActions } from "./syncActions";

/** The issues of the newest completed audit per host, each with its action. */
export async function getIssues(input: { projectId: string }) {
  const { projectId } = input;
  // A deep link to Issues must find the actions of the latest audit.
  await syncActions(projectId, SYSTEM_ACTOR);
  const audits = newestPerHost(
    await GrowthActionImportRepository.listCompletedAudits(projectId),
  ).flatMap((audit) => {
    const host = auditHost(audit.startUrl);
    return host ? [{ ...audit, host }] : [];
  });
  const [counts, sources, actions] = await Promise.all([
    GrowthActionImportRepository.getIssueCounts(
      projectId,
      audits.map((audit) => audit.id),
    ),
    GrowthActionRepository.listSources(projectId),
    GrowthActionRepository.listActions(projectId),
  ]);

  const actionById = new Map(actions.map((action) => [action.id, action]));
  const sourcesByAction = groupBy(sources, (source) => source.actionId);
  const actionIdBySourceKey = new Map(
    sources.map((source) => [source.sourceKey, source.actionId]),
  );
  const countsByAudit = groupBy(counts, (row) => row.auditId);

  const issues = audits.flatMap((audit) =>
    [...foldCounts(countsByAudit[audit.id] ?? [])].map(([issueType, found]) => {
      // An issue type without a descriptor has no action.
      const action = actionById.get(
        actionIdBySourceKey.get(`audit:${issueType}:${audit.host}`) ?? "",
      );
      return {
        issueType,
        severity: found.severity,
        host: audit.host,
        pages: found.pages,
        auditId: audit.id,
        auditDate: audit.completedAt,
        actionId: action?.id ?? null,
        actionStatus: action?.status ?? null,
        stillDetected: action
          ? isStillDetected(action, sourcesByAction[action.id] ?? [])
          : false,
      };
    }),
  );

  return {
    audits: audits.map((audit) => ({
      id: audit.id,
      host: audit.host,
      startUrl: audit.startUrl,
      completedAt: audit.completedAt,
    })),
    issues: sortBy(
      issues,
      (issue) => ISSUE_SEVERITY_ORDER[issue.severity],
      [(issue) => issue.pages, "desc"],
      (issue) => issue.issueType,
      (issue) => issue.host,
    ),
  };
}

/** Every page of one of the project's audits that has the issue. */
export async function getIssuePages(input: {
  projectId: string;
  auditId: string;
  issueType: string;
}) {
  const rows = await GrowthActionImportRepository.listAffectedPages(
    input.projectId,
    input.auditId,
    input.issueType,
  );
  return { urls: rows.map((row) => row.pageUrl) };
}
