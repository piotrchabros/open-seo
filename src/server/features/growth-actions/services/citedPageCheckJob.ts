import type { WorkflowStep } from "cloudflare:workers";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { aiBrands } from "@/server/features/ai-visibility/services/aiVisibilityConfiguration";
import { CitedPageRepository } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import { CitedPageService } from "@/server/features/growth-actions/services/CitedPageService";
import { judgeCitedPage } from "@/server/features/growth-actions/services/citedPageCheck";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { fetchReadinessPage } from "@/server/lib/readiness/fetchPage";
import { describeError } from "@/server/lib/errors";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP } from "@/server/workflows/stepConfigs";
import { actionUrlKey } from "@/shared/action-keys";

type CheckJob = { projectId: string; subjectId: string; pageIds?: string[] };
type DuePage = {
  id: string;
  url: string;
  urlKey: string;
  ruleKey: string | null;
  classSource: string;
};

/**
 * Reads each due cited page, one free step per page, and stores whether the
 * project's brand is on it. A page whose step fails stays due for the next
 * check. Step results are metadata only, never page text.
 */
export async function runCitedPageCheckJob(
  job: CheckJob,
  step: WorkflowStep,
): Promise<void> {
  const { projectId, pageIds } = job;
  const started = await pgStep(step, "start", FREE_STEP, async () => {
    const project = await ProjectRepository.getProjectById(projectId);
    if (!project?.domain) return null;
    const competitors = await AiVisibilityRepository.listCompetitors(projectId);
    const due = await CitedPageService.selectDuePages(projectId, pageIds);
    return {
      brands: aiBrands(project, competitors),
      pages: due.map(
        ({ id, url, urlKey, ruleKey, classSource }): DuePage => ({
          id,
          url,
          urlKey,
          ruleKey,
          classSource,
        }),
      ),
    };
  });
  if (!started) return;

  const { brands, pages } = started;
  for (const [i, page] of pages.entries()) {
    try {
      await pgStep(step, `page-${i}`, FREE_STEP, async () => {
        await checkPage(projectId, page, brands);
        return null;
      });
    } catch (error) {
      console.warn("[cited-pages] check failed", page.id, describeError(error));
    }
  }
}

const unreadable = (error: string) => ({
  status: "unreadable" as const,
  brandPresent: null,
  error,
  confirmed: null,
  competitors: [],
});

async function checkPage(
  projectId: string,
  page: DuePage,
  brands: Parameters<typeof judgeCitedPage>[0]["brands"],
): Promise<void> {
  const fetched = await fetchReadinessPage(page.url);
  let result;
  if (!fetched.ok) {
    result = unreadable(fetched.error);
  } else if (fetched.status >= 300) {
    result = unreadable(`The page returned HTTP ${fetched.status}.`);
  } else if (actionUrlKey(fetched.finalUrl) !== page.urlKey) {
    result = unreadable("The page redirects to a different page.");
  } else {
    const { analyzeHtml } = await import("@/server/lib/audit/page-analyzer");
    result = judgeCitedPage({
      html: fetched.html,
      analysis: analyzeHtml(fetched.html, fetched.finalUrl, fetched.status, 0),
      page,
      brands,
    });
  }
  await CitedPageRepository.saveCheck({
    projectId,
    pageId: page.id,
    now: new Date().toISOString(),
    result,
  });
}
