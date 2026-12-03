import { groupBy, sortBy, sumBy, uniqueBy } from "remeda";
import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { toPlanItem } from "@/server/features/content-plan/services/planView";
import {
  PAGE_ROWS,
  searchWindow,
  sumRows,
  toMetrics,
  weigh,
} from "@/server/features/content-plan/services/topicSearchData";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { isLive } from "@/server/features/growth-actions/services/contentFindings";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { actionUrlKey } from "@/shared/action-keys";
import type { ContentPlanOverview } from "@/types/schemas/contentPlan";

const BEST_PAGES = 10;

type Page = { url: string; urlKey: string; title: string };
type SearchResults = Pick<
  ContentPlanOverview,
  "impressions" | "impressionsReason" | "bestPages"
>;

const missing = (
  impressionsReason: SearchResults["impressionsReason"],
): SearchResults => ({ impressions: null, impressionsReason, bestPages: [] });

async function readSearchResults(
  projectId: string,
  { from, to }: ContentPlanOverview["period"],
  pages: Page[],
): Promise<SearchResults> {
  // The whole range is too recent to have final data.
  if (to < from) return missing("no_data");
  try {
    const { rows } = await GscService.getPerformance({
      projectId,
      startDate: from,
      endDate: to,
      dimensions: ["page"],
      // Without pages the call only tells whether Search Console answers.
      rowLimit: pages.length > 0 ? PAGE_ROWS : 1,
      dataState: "final",
    });
    if (pages.length === 0) return missing("no_published_pages");
    // Variants of one URL, such as with and without www, count together.
    const rowsByKey = groupBy(
      rows,
      (row) => actionUrlKey(row.keys?.[0] ?? "") ?? undefined,
    );
    const found = pages.flatMap(({ url, urlKey, title }) => {
      const pageRows = rowsByKey[urlKey];
      return pageRows
        ? [{ url, title, ...toMetrics(sumRows(pageRows.map(weigh))) }]
        : [];
    });
    if (found.length === 0) return missing("no_data");
    return {
      impressions: sumBy(found, (page) => page.impressions),
      impressionsReason: null,
      bestPages: sortBy(found, [(page) => page.impressions, "desc"]).slice(
        0,
        BEST_PAGES,
      ),
    };
  } catch (error) {
    if (error instanceof GscNotConnectedError) return missing("not_connected");
    if (isExpectedGrantFailure(error)) return missing("failed");
    throw error;
  }
}

/** Search results of the published articles, and how far the plan is today. */
export async function getPlanOverview(input: {
  projectId: string;
  from: string;
  to: string;
}): Promise<ContentPlanOverview> {
  const { projectId, from } = input;
  const lastFinalDay = searchWindow(1).to;
  const period = {
    from,
    to: input.to < lastFinalDay ? input.to : lastFinalDay,
  };
  const [articles, planItems] = await Promise.all([
    ContentRepository.listItems(projectId, {}),
    ContentPlanRepository.listItems(projectId),
  ]);
  const pages = articles.flatMap(({ status, publicationUrl: url, title }) => {
    const urlKey = url && isLive(status) ? actionUrlKey(url) : null;
    return url && urlKey ? [{ url, urlKey, title }] : [];
  });
  const planResults: ContentPlanOverview["planResults"] = {
    planned: 0,
    writing: 0,
    ready: 0,
    published: 0,
    dropped: 0,
  };
  for (const row of planItems) planResults[toPlanItem(row).status] += 1;
  return {
    period,
    ...(await readSearchResults(
      projectId,
      period,
      uniqueBy(pages, (page) => page.urlKey),
    )),
    planResults,
  };
}
