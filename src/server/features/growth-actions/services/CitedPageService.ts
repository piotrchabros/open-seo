import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { listTopCitedPages } from "@/server/features/ai-visibility/repositories/aiResultsWindowRepository";
import { CitedPageRepository } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import { classifyCitedPage } from "@/server/features/growth-actions/services/citedPageClassification";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { AppError, describeError } from "@/server/lib/errors";
import {
  findLiveRecentGrowthJob,
  startGrowthJob,
} from "@/server/workflows/growthJobs";
import { actionUrlKey } from "@/shared/action-keys";
import type {
  CitedPageCheckStatus,
  CitedPageClass,
} from "@/types/schemas/growthActions";

const DAY_MS = 86_400_000;
const SCOPE_DAYS = 90;
const SCOPE_MIN_ANSWERS = 2;
const SCOPE_LIMIT = 200;
// Rows read before re-keying merges the ones the SQL grouped apart.
const SCOPE_READ_LIMIT = 250;
const RECHECK_AFTER_MS = 30 * DAY_MS;
const MAX_DUE_PAGES = 25;

/** The pages AI answers cite most, keyed like actions are. */
async function scopePages(projectId: string) {
  const end = new Date();
  const rows = await listTopCitedPages({
    projectId,
    start: new Date(end.getTime() - SCOPE_DAYS * DAY_MS).toISOString(),
    end: end.toISOString(),
    minAnswers: SCOPE_MIN_ANSWERS,
    limit: SCOPE_READ_LIMIT,
  });
  // The SQL key is coarser than actionUrlKey, so one key may arrive twice.
  const merged = new Map<string, (typeof rows)[number] & { urlKey: string }>();
  for (const row of rows) {
    const urlKey = actionUrlKey(row.url);
    if (urlKey === null) continue;
    const seen = merged.get(urlKey);
    if (!seen || row.answers > seen.answers)
      merged.set(urlKey, { ...row, urlKey });
  }
  return sortBy(
    [...merged.values()],
    [(row) => row.answers, "desc"],
    (row) => row.urlKey,
  ).slice(0, SCOPE_LIMIT);
}

/** Stores the scope's pages with their rule class; no-op without a project domain. */
async function classifyProject(projectId: string): Promise<void> {
  const project = await ProjectRepository.getProjectById(projectId);
  if (!project?.domain) return;
  const competitors = await AiVisibilityRepository.listCompetitors(projectId);
  const ownDomain = project.domain;
  const competitorDomains = competitors.map((row) => row.domain);
  const pages = await scopePages(projectId);
  await CitedPageRepository.upsertClassified(
    projectId,
    pages.map((page) => {
      const { class: pageClass, ruleKey } = classifyCitedPage({
        url: page.url,
        title: page.title,
        ownDomain,
        competitorDomains,
      });
      return {
        urlKey: page.urlKey,
        url: page.url,
        domain: page.domain,
        title: page.title,
        class: pageClass,
        ruleKey,
      };
    }),
    new Date().toISOString(),
  );
}

const worthChecking = (page: { class: string; ruleKey: string | null }) =>
  page.class === "listicle" ||
  page.class === "directory" ||
  (page.class === "unknown" && page.ruleKey?.startsWith("path_") === true);

/**
 * At most 25 pages to check. With ids: those pages of this project, any class.
 * Without: in-scope pages worth a look (a list, a directory, or a path that
 * looks like one), never checked first, then the ones last checked over 30
 * days ago, oldest first.
 */
async function selectDuePages(projectId: string, pageIds?: string[]) {
  const pages = await CitedPageRepository.listPages(projectId);
  if (pageIds) {
    const wanted = new Set(pageIds);
    return pages.filter((page) => wanted.has(page.id)).slice(0, MAX_DUE_PAGES);
  }
  const inScope = new Set(
    (await scopePages(projectId)).map((row) => row.urlKey),
  );
  const staleBefore = new Date(Date.now() - RECHECK_AFTER_MS).toISOString();
  const due = pages.filter(
    (page) =>
      inScope.has(page.urlKey) &&
      worthChecking(page) &&
      (page.checkStatus === "unchecked" ||
        (page.checkedAt !== null && page.checkedAt < staleBefore)),
  );
  return sortBy(
    due,
    (page) => (page.checkStatus === "unchecked" ? 0 : 1),
    (page) => page.checkedAt ?? "",
  ).slice(0, MAX_DUE_PAGES);
}

/** Classifies, then starts a check job unless one is live or nothing is due. */
async function startCheck(input: {
  projectId: string;
  organizationId: string;
  pageIds?: string[];
}): Promise<{ started: boolean }> {
  const { projectId, organizationId, pageIds } = input;
  await classifyProject(projectId);
  if (await findLiveRecentGrowthJob(env, projectId, "citedPageCheck")) {
    return { started: false };
  }
  if (!(await selectDuePages(projectId, pageIds)).length) {
    return { started: false };
  }
  await startGrowthJob(env, {
    kind: "citedPageCheck",
    projectId,
    organizationId,
    subjectId: crypto.randomUUID(),
    pageIds,
  });
  return { started: true };
}

/** What the cited pages list sends to the app. */
type CitedPageRow = {
  id: string;
  url: string;
  domain: string;
  title: string | null;
  class: CitedPageClass;
  classSource: "rule" | "user";
  checkStatus: CitedPageCheckStatus;
  brandPresent: boolean | null;
  checkError: string | null;
  checkedAt: string | null;
  answers: number;
  competitors: { domain: string; name: string }[];
};

/** The stored in-scope pages that match the filters, most cited first. */
async function listCitedPages(input: {
  projectId: string;
  class?: CitedPageClass;
  checkStatus?: CitedPageCheckStatus;
  q?: string;
}): Promise<{ pages: CitedPageRow[]; checking: boolean }> {
  const { projectId } = input;
  const [scope, stored, live] = await Promise.all([
    scopePages(projectId),
    CitedPageRepository.listPages(projectId),
    findLiveRecentGrowthJob(env, projectId, "citedPageCheck"),
  ]);
  const byKey = new Map(stored.map((page) => [page.urlKey, page]));
  const needle = input.q?.toLowerCase();
  const pages: CitedPageRow[] = [];
  for (const row of scope) {
    const page = byKey.get(row.urlKey);
    if (!page) continue;
    if (input.class && page.class !== input.class) continue;
    if (input.checkStatus && page.checkStatus !== input.checkStatus) continue;
    if (
      needle &&
      !`${page.url} ${page.title ?? ""}`.toLowerCase().includes(needle)
    ) {
      continue;
    }
    const checked = page.checkStatus === "checked";
    pages.push({
      id: page.id,
      url: page.url,
      domain: page.domain,
      title: page.title,
      class: page.class,
      classSource: page.classSource,
      checkStatus: page.checkStatus,
      brandPresent: checked ? page.brandPresent : null,
      checkError: page.checkError,
      checkedAt: page.checkedAt,
      answers: row.answers,
      competitors: checked ? page.competitors : [],
    });
  }
  return { pages, checking: live !== null };
}

/** Sets a user's class on one page of the project. */
async function setClass(input: {
  projectId: string;
  citedPageId: string;
  class: CitedPageClass;
}) {
  const row = await CitedPageRepository.setClass(
    input.projectId,
    input.citedPageId,
    input.class,
    new Date().toISOString(),
  );
  if (!row) throw new AppError("NOT_FOUND", "Cited page not found.");
  return row;
}

/** The AI visibility workflow's last step; a failure is logged, never thrown. */
async function refreshCitedPagesAfterAiRun(runId: string): Promise<null> {
  try {
    const run = await AiVisibilityRepository.getRunInternal(runId);
    const project = run
      ? await ProjectRepository.getProjectById(run.projectId)
      : null;
    if (project) {
      await startCheck({
        projectId: project.id,
        organizationId: project.organizationId,
      });
    }
  } catch (error) {
    console.warn("[cited-pages] refresh failed", runId, describeError(error));
  }
  return null;
}

export const CitedPageService = {
  classifyProject,
  startCheck,
  listCitedPages,
  setClass,
  selectDuePages,
  refreshCitedPagesAfterAiRun,
};
