import { sortBy, uniqueBy } from "remeda";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type { ActionCandidate } from "@/server/features/growth-actions/types";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { actionUrlKey } from "@/shared/action-keys";
import { auditCandidates, auditHost } from "./auditFindings";

/**
 * The state of every audit finding the project can judge, as action
 * candidates. A finding that is not returned has no verdict; it was not
 * withdrawn. Rules only: no model and no provider call.
 */
export async function importFindings(
  projectId: string,
): Promise<ActionCandidate[]> {
  const [storedActions, sources, audits, keyPages] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
    GrowthActionImportRepository.listCompletedAudits(projectId),
    ProjectContextRepository.listKeyPages(projectId),
  ]);

  const keyByActionId = new Map(storedActions.map((a) => [a.id, a.dedupeKey]));
  const known = new Map(sources.map((source) => [source.sourceKey, source]));
  const dedupeKeyOf = (sourceKey: string) =>
    keyByActionId.get(known.get(sourceKey)?.actionId ?? "");

  const newestAudits = newestPerHost(audits);
  const auditIds = newestAudits.map((audit) => audit.id);
  const [counts, pages, reads] = await Promise.all([
    GrowthActionImportRepository.getIssueCounts(projectId, auditIds),
    GrowthActionImportRepository.listIssuePages(projectId, auditIds),
    GrowthActionImportRepository.listFetchOutcomes(projectId, auditIds),
  ]);

  const keyPageKeys = new Set(
    keyPages.map((page) => actionUrlKey(page.url) ?? page.url),
  );

  return auditCandidates({
    projectId,
    dedupeKeyOf,
    keyPageKeys,
    audits: newestAudits,
    counts,
    pages: sortBy(pages, (page) => page.pageUrl),
    fetches: reads,
    knownSources: sources.filter((source) => source.kind === "audit_issue"),
  });
}

function newestPerHost(
  audits: Awaited<
    ReturnType<typeof GrowthActionImportRepository.listCompletedAudits>
  >,
) {
  const completed = audits.flatMap(({ completedAt, ...audit }) =>
    completedAt ? [{ ...audit, completedAt }] : [],
  );
  return uniqueBy(
    sortBy(
      completed,
      [(audit) => audit.completedAt, "desc"],
      (audit) => audit.id,
    ),
    (audit) => auditHost(audit.startUrl) ?? audit.id,
  );
}
