import { ContentRepository as repo } from "../repositories/ContentRepository";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { checkArticle, type ArticleCheck } from "@/shared/article-check";
import { resolveKeywordDataLanguage } from "@/shared/keyword-locations";
import { CONTENT_BODY_KINDS, type ContentScore } from "@/types/schemas/content";

/** The project facts the checker and keyphrase suggestions need. */
export async function projectSeoContext(projectId: string): Promise<{
  language: string;
  projectDomain: string | null;
  market: { locationCode: number; languageCode: string } | null;
}> {
  const [config, project] = await Promise.all([
    AiVisibilityRepository.getConfiguration(projectId),
    AiVisibilityRepository.getProject(projectId),
  ]);
  return {
    language: config?.tracker.languageCode ?? project?.languageCode ?? "en",
    projectDomain: project?.domain ?? null,
    market: project
      ? {
          locationCode: project.locationCode,
          languageCode: resolveKeywordDataLanguage(
            project.locationCode,
            project.languageCode,
          ),
        }
      : null,
  };
}

export async function languageOf(projectId: string): Promise<string> {
  return (await projectSeoContext(projectId)).language;
}

/** Checks Markdown with the item's SEO fields, as the editor does; null when the item is gone. */
export async function checkItemMarkdown(
  projectId: string,
  itemId: string,
  markdown: string,
): Promise<ArticleCheck | null> {
  const [item, synonyms, ctx] = await Promise.all([
    repo.getItem(projectId, itemId),
    repo.listSynonyms(projectId, itemId),
    projectSeoContext(projectId),
  ]);
  if (!item) return null;
  const usedKeyphrases = item.focusKeyphrase
    ? await repo.listSameKeyphrase(projectId, item.focusKeyphrase, itemId)
    : [];
  return checkArticle({
    markdown,
    title: item.seoTitle ?? item.title,
    metaDescription: item.metaDescription,
    slug: item.slug,
    keyphrase: item.focusKeyphrase,
    synonyms,
    language: ctx.language,
    projectDomain: ctx.projectDomain,
    usedKeyphrases,
  });
}

/** Checks the latest body with the shared checker and stores both scores; null (nothing stored) when the item has no body. */
export async function scoreItem(
  projectId: string,
  itemId: string,
): Promise<{
  seoScore: ContentScore;
  readabilityScore: ContentScore;
} | null> {
  const latest = await repo.latestVersion(
    projectId,
    itemId,
    CONTENT_BODY_KINDS,
  );
  const check =
    latest && (await checkItemMarkdown(projectId, itemId, latest.bodyMarkdown));
  if (!latest || !check) return null;
  const scores = {
    seoScore: check.seo.score,
    readabilityScore: check.readability.score,
  };
  await repo.saveScores(projectId, itemId, {
    ...scores,
    scoredVersionId: latest.id,
  });
  return scores;
}
