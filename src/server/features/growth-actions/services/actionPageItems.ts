import type { growthActionTargets } from "@/db/schema";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type { StoredSource } from "@/server/features/growth-actions/types";
import { actionUrlKey } from "@/shared/action-keys";

type StoredTarget = typeof growthActionTargets.$inferSelect;

const isLive = (status: string | null) =>
  status === "published" || status === "tracked";

/**
 * The live content item behind each page target; null when the page has none.
 * The recommendation's own item comes first: its resolved rules depend on it.
 */
export async function listPageItems(
  projectId: string,
  sources: StoredSource[],
  targets: StoredTarget[],
): Promise<{ url: string; itemId: string | null }[]> {
  const pages = targets.flatMap((target) =>
    target.kind === "page" && target.url ? [target.url] : [],
  );
  if (pages.length === 0) return [];

  const recommendationIds = new Set(
    sources.flatMap((source) => source.contentRecommendationId ?? []),
  );
  const [findings, items] = await Promise.all([
    GrowthActionImportRepository.listContentFindings(projectId),
    ContentRepository.listForRules(projectId),
  ]);

  const byKey = new Map<string, string>();
  for (const item of items) {
    const key = item.publicationUrl && actionUrlKey(item.publicationUrl);
    if (key && isLive(item.status)) byKey.set(key, item.id);
  }
  for (const row of findings) {
    if (!recommendationIds.has(row.id) || !row.contentItemId) continue;
    const url = row.itemPublicationUrl ?? row.url;
    const key = url && actionUrlKey(url);
    if (key && isLive(row.itemStatus)) byKey.set(key, row.contentItemId);
  }

  return pages.map((url) => {
    const key = actionUrlKey(url);
    return { url, itemId: (key && byKey.get(key)) || null };
  });
}
