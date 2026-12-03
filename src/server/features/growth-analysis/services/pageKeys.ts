import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import {
  newestPerHost,
  urlKeyResolver,
} from "@/server/features/growth-actions/services/importFindings";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { actionUrlKey } from "@/shared/action-keys";

/** The same page keys as the import of stored findings uses. */
export async function loadPageKeys(projectId: string) {
  const [keyPages, audits] = await Promise.all([
    ProjectContextRepository.listKeyPages(projectId),
    GrowthActionImportRepository.listCompletedAudits(projectId),
  ]);
  const moves = await GrowthActionImportRepository.listUrlMoves(
    projectId,
    newestPerHost(audits).map((audit) => audit.id),
  );
  return {
    keyPageKeys: new Set(
      keyPages.map((page) => actionUrlKey(page.url) ?? page.url),
    ),
    urlKeyOf: urlKeyResolver(moves),
  };
}
