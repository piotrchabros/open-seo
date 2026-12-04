import { env } from "cloudflare:workers";
import { sort, sortBy } from "remeda";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { refreshRecommendationsQuietly } from "@/server/features/content/services/contentRecommendations";
import { ContentService } from "@/server/features/content/services/ContentService";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { AppError } from "@/server/lib/errors";
import { parseKeyphrase } from "@/shared/article-check/keyphrase";
import { languageFor } from "@/shared/article-check/language";
import type { ContentStyleKey } from "@/shared/content-styles";
import {
  CONTENT_MAX_BRIEF_CHARS,
  normalizeKeyphrase,
} from "@/types/schemas/content";
import type {
  PolishedTopicTitles,
  TitleSuggestion,
  TopicTitles,
} from "@/types/schemas/contentPlan";
import { ContentTopicService } from "./ContentTopicService";
import { isQuestion } from "./topicBrief";
import {
  POLISH_CALL_MAX_USD,
  canPolishTitles,
  polishTitles,
} from "./topicTitlePolish";

type Customer = BillingCustomerContext & { projectId: string };

const MAX_TITLES = 3;
const MAX_TITLE_CHARS = 60;

// Written for OpenSEO; {K} is the keyword with its first letter capitalised.
const TEMPLATES: Record<string, string[]> = {
  pl: ["{K} – poradnik", "{K}: na co zwrócić uwagę", "{K} – co warto wiedzieć"],
  en: [
    "{K}: a practical guide",
    "{K}: what to look for",
    "{K}: what you need to know",
  ],
};

/** Highest search volume first, then Search Console impressions; stable. */
export function rankTopicKeywords<
  K extends { volume: number | null; searchImpressions: number | null },
>(keywords: readonly K[]): K[] {
  return sortBy(
    keywords,
    [(k) => k.volume ?? -1, "desc"],
    [(k) => k.searchImpressions ?? -1, "desc"],
  );
}

function titleFor(keyword: string, index: number, languageCode: string) {
  const capitalised = keyword.charAt(0).toLocaleUpperCase() + keyword.slice(1);
  let title = capitalised;
  if (isQuestion(keyword)) {
    if (!title.endsWith("?")) title += "?";
  } else {
    const template = TEMPLATES[languageCode]?.[index];
    if (template) title = template.replace("{K}", capitalised);
  }
  return title.length > MAX_TITLE_CHARS ? capitalised : title;
}

/** Up to three rule titles from the topic's stored keywords; buys nothing. */
async function loadTitles(projectId: string, topicId: string) {
  const market = await ContentTopicService.marketOf(projectId);
  const [topics, keywords] = await Promise.all([
    ContentTopicRepository.listTopics(projectId),
    ContentTopicRepository.listKeywords(projectId, market),
  ]);
  const topic = topics.find((t) => t.id === topicId);
  if (!topic) throw new AppError("NOT_FOUND", "Topic not found.");

  const rows = keywords
    .filter((k) => k.topicId === topicId)
    .map((k) => ({
      keyword: k.keyword,
      volume: k.searchVolume,
      searchImpressions: k.searchImpressions,
    }));
  const language = languageFor(market.languageCode);
  const seen = new Set<string>();
  const titles: TitleSuggestion[] = [];
  for (const row of rankTopicKeywords(rows)) {
    if (titles.length === MAX_TITLES) break;
    // Equal stem sets only, not subsets: long-tail keywords contain the main
    // one and still make a different article.
    const stems = parseKeyphrase(row.keyword, language)?.stems ?? [];
    const unique = [...new Set(stems)];
    const key = sort(unique, (a, b) => a.localeCompare(b)).join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push({
      title: titleFor(row.keyword, titles.length, language.code),
      keyword: row.keyword,
      volume: row.volume,
      impressions: row.searchImpressions,
      polished: false,
    });
  }
  return {
    titles,
    volumesMissing: rows.every((r) => r.volume === null),
    topicName: topic.name,
    languageCode: market.languageCode,
  };
}

/** Rule titles plus the cost bound of polishing them; buys nothing. */
async function getTopicTitles(input: {
  projectId: string;
  topicId: string;
}): Promise<TopicTitles> {
  const { titles, volumesMissing } = await loadTitles(
    input.projectId,
    input.topicId,
  );
  return {
    titles,
    volumesMissing,
    polishEstimateUsd:
      titles.length > 0 && canPolishTitles(env) ? POLISH_CALL_MAX_USD : null,
  };
}

/** Rewrites the rule titles with a language model; the cost is billed as used. */
async function polishTopicTitles(input: {
  customer: Customer;
  topicId: string;
  maxCostUsd: number;
}): Promise<PolishedTopicTitles> {
  const { customer, topicId, maxCostUsd } = input;
  const { projectId } = customer;
  const { titles, topicName, languageCode } = await loadTitles(
    projectId,
    topicId,
  );
  if (titles.length === 0)
    throw new AppError(
      "VALIDATION_ERROR",
      "This topic has no keywords to suggest titles from.",
    );
  if (!canPolishTitles(env))
    throw new AppError(
      "VALIDATION_ERROR",
      "No language model is set up to polish titles.",
    );
  if (Math.round(POLISH_CALL_MAX_USD * 1e6) > Math.round(maxCostUsd * 1e6))
    throw new AppError(
      "VALIDATION_ERROR",
      "The estimate changed. Review the new cost before starting.",
    );

  const [sections, competitors] = await Promise.all([
    ProjectContextRepository.listSections(projectId),
    ProjectContextRepository.listCompetitors(projectId),
  ]);
  return polishTitles({
    customer,
    languageCode,
    topicName,
    overview:
      sections.find((section) => section.key === "business_overview")
        ?.content ?? "",
    competitors: competitors.slice(0, 5).map((c) => c.name ?? c.domain),
    titles,
  });
}

/**
 * Links a content item to a topic and sets its focus keyphrase. topic_id has
 * no foreign key, so every caller reads the topic project-scoped first.
 */
export async function linkItemToTopic(
  customer: Customer,
  itemId: string,
  topicId: string,
  keyword: string | undefined,
): Promise<void> {
  await ContentRepository.updateItem(
    customer.projectId,
    itemId,
    { topicId },
    new Date().toISOString(),
  );
  if (keyword)
    await ContentService.saveSeo({
      customer,
      itemId,
      focusKeyphrase: normalizeKeyphrase(keyword).slice(0, 100),
    });
}

/** A draft article with the chosen title, keyphrase and the topic's brief. */
async function createArticleFromTitle(input: {
  customer: Customer;
  topicId: string;
  title: string;
  keyword: string;
}): Promise<{ itemId: string }> {
  const { customer, topicId, title, keyword } = input;
  const { projectId } = customer;
  // Before createItem, so a missing topic leaves no item.
  const { brief } = await ContentTopicService.getTopic({
    projectId,
    organizationId: customer.organizationId,
    topicId,
  });
  const { itemId } = await ContentService.createItem(
    { customer, origin: "title", title },
    { forAction: true },
  );
  try {
    await linkItemToTopic(customer, itemId, topicId, keyword);
    await ContentService.saveStep({
      customer,
      itemId,
      step: "brief",
      briefMarkdown: brief.markdown.slice(0, CONTENT_MAX_BRIEF_CHARS),
    });
  } catch (error) {
    await ContentRepository.deleteItem(projectId, itemId);
    throw error;
  }
  await refreshRecommendationsQuietly(projectId);
  return { itemId };
}

/** The chosen title's article, queued for generation; a refused request leaves nothing. */
async function generateArticleFromTitle(input: {
  customer: Customer;
  topicId: string;
  title: string;
  keyword: string;
  documentIds?: string[];
  style?: ContentStyleKey;
}): Promise<{ itemId: string; estimatedCredits: number | null }> {
  const { customer, documentIds, style } = input;
  const { projectId, organizationId } = customer;
  // Key, credits and allowance, before anything is created.
  await ContentService.assertCanGenerate(customer);
  const { itemId } = await createArticleFromTitle(input);
  try {
    if (documentIds?.length)
      await ContentService.saveStep({
        customer,
        itemId,
        step: "knowledge",
        documentIds,
      });
    if (style)
      await ContentService.saveStep({ customer, itemId, step: "style", style });
    // Read before queueing, so a failure here never deletes an item with a job queued.
    const { estimatedCredits } = await ContentService.getItem({
      projectId,
      organizationId,
      itemId,
    });
    await ContentService.generateArticle({ customer, itemId });
    return { itemId, estimatedCredits };
  } catch (error) {
    await ContentRepository.deleteItem(projectId, itemId);
    await refreshRecommendationsQuietly(projectId);
    throw error;
  }
}

export const TopicTitleService = {
  getTopicTitles,
  polishTopicTitles,
  createArticleFromTitle,
  generateArticleFromTitle,
};
