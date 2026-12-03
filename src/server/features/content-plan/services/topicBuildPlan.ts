import { sortBy } from "remeda";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { aiBrandNames } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import {
  keywordStems,
  selectNewKeywords,
} from "@/server/features/content-plan/services/topicGrouping";
import type {
  Market,
  SearchQuery,
  StoredKeyword,
  StoredSource,
} from "@/server/features/content-plan/types";
import { KeywordResearchRepository } from "@/server/features/keywords/repositories/KeywordResearchRepository";
import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { ownBrandName } from "@/shared/ai-visibility";

type PlanProject = {
  id: string;
  name: string;
  brandName: string | null;
  domain: string | null;
  locationCode: number;
  languageCode: string;
};

/** Keywords that count against the 2,000 limit; saved, fan-out and user ones do not. */
function countLimited(
  keywords: Pick<StoredKeyword, "id">[],
  sources: Pick<StoredSource, "keywordId" | "source">[],
): number {
  const exempt = new Set(
    sources
      .filter((s) => ["saved", "fan_out", "user"].includes(s.source))
      .map((s) => s.keywordId),
  );
  return keywords.filter((k) => !exempt.has(k.id)).length;
}

/** The Search Console queries a build adds, best first, up to the keyword limit. */
export function selectSearchKeywords(
  stored: Pick<StoredKeyword, "id" | "keyword">[],
  sources: Pick<StoredSource, "keywordId" | "source">[],
  rows: SearchQuery[],
): string[] {
  return selectNewKeywords(
    countLimited(stored, sources),
    new Set(stored.map((k) => k.keyword)),
    sortBy(
      rows,
      [(r) => r.clicks, "desc"],
      [(r) => r.impressions, "desc"],
      [(r) => r.keyword, "asc"],
    ).map((r) => r.keyword),
  );
}

/** What the project offers and who it competes with, for set-aside and fit. */
export async function loadOfferContext(project: PlanProject, market: Market) {
  const [sections, competitors, configuration, saved, researchKeywords] =
    await Promise.all([
      ProjectContextRepository.listSections(project.id),
      ProjectContextRepository.listCompetitors(project.id),
      AiVisibilityRepository.getConfiguration(project.id),
      KeywordResearchRepository.listSavedKeywordsByProject({
        projectId: project.id,
      }),
      AiVisibilityRepository.listResearchKeywords(project.id),
    ]);
  const prompts = (configuration?.prompts ?? [])
    .filter((p) => !p.archived)
    .map((p) => ({ id: p.id, text: p.text, topic: p.topic }));
  const savedKeywords = saved.rows
    .filter(
      ({ row }) =>
        row.locationCode === market.locationCode &&
        row.languageCode === market.languageCode,
    )
    .map(({ row }) => normalizeKeyword(row.keyword));
  const offerText = [
    ...sections.map((s) => s.content),
    ...researchKeywords,
  ].join("\n");
  const vocabulary = new Set(
    keywordStems(
      [offerText, ...prompts.map((p) => p.text), ...savedKeywords].join("\n"),
    ),
  );
  const brandNames = (name: string, domain: string, own: boolean) =>
    aiBrandNames({ name, domain, own }).filter(Boolean);
  return {
    vocabulary,
    offerText,
    ownBrandNames: brandNames(
      ownBrandName(project),
      project.domain ?? "",
      true,
    ),
    competitorBrandNames: competitors.flatMap((c) =>
      brandNames(c.name ?? c.domain, c.domain, false),
    ),
    prompts,
    savedKeywords,
    researchKeywords: researchKeywords.map(normalizeKeyword),
  };
}
