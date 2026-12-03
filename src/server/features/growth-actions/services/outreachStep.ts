import type { growthActionTargets } from "@/db/schema";
import { listCitingAnswers } from "@/server/features/ai-visibility/repositories/aiResultsWindowRepository";
import { CitedPageRepository } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import type { StoredSource } from "@/server/features/growth-actions/types";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import {
  aiBrandLabel,
  ownBrandName,
  type AiEngine,
} from "@/shared/ai-visibility";
import type {
  CitedPageCheckStatus,
  CitedPageClass,
} from "@/types/schemas/growthActions";
import { outreachTemplate } from "./outreachTemplate";

const DAY_MS = 86_400_000;
const CITING_DAYS = 90;
const CITING_LIMIT = 10;

export type OutreachDetails = {
  kind: "outreach";
  page: {
    citedPageId: string | null;
    url: string;
    domain: string;
    title: string | null;
    class: CitedPageClass | null;
    checkStatus: CitedPageCheckStatus | null;
    brandPresent: boolean | null;
    checkError: string | null;
    checkedAt: string | null;
  } | null;
  competitors: { domain: string; name: string }[];
  citingAnswers: {
    observationId: string;
    promptId: string;
    prompt: string;
    engine: AiEngine;
    answeredAt: string;
  }[];
  template: string;
};

/** The page to pitch, who else it names, the answers citing it, and a starting message. */
export async function readOutreachDetails(input: {
  projectId: string;
  sources: StoredSource[];
  targets: (typeof growthActionTargets.$inferSelect)[];
}): Promise<OutreachDetails> {
  const { projectId } = input;
  const citedPageId =
    input.sources.find((source) => source.kind === "cited_page")?.citedPageId ??
    null;
  const stored = citedPageId
    ? (await CitedPageRepository.listPages(projectId)).find(
        (page) => page.id === citedPageId,
      )
    : undefined;
  const targetUrl =
    input.targets.find((target) => target.kind === "page" && target.url)?.url ??
    null;
  const page: OutreachDetails["page"] = stored
    ? {
        citedPageId: stored.id,
        url: stored.url,
        domain: stored.domain,
        title: stored.title,
        class: stored.class,
        checkStatus: stored.checkStatus,
        brandPresent: stored.brandPresent,
        checkError: stored.checkError,
        checkedAt: stored.checkedAt,
      }
    : targetUrl
      ? {
          citedPageId: null,
          url: targetUrl,
          domain: hostOf(targetUrl),
          title: null,
          class: null,
          checkStatus: null,
          brandPresent: null,
          checkError: null,
          checkedAt: null,
        }
      : null;
  const competitors = stored?.competitors ?? [];

  const end = new Date();
  const [project, citingAnswers] = await Promise.all([
    ProjectRepository.getProjectById(projectId),
    page
      ? listCitingAnswers({
          projectId,
          start: new Date(end.getTime() - CITING_DAYS * DAY_MS).toISOString(),
          end: end.toISOString(),
          url: page.url,
          limit: CITING_LIMIT,
        })
      : [],
  ]);
  return {
    kind: "outreach",
    page,
    competitors,
    citingAnswers,
    template: outreachTemplate({
      languageCode: project?.languageCode ?? "en",
      brand: project ? outreachBrand(project) : "[your brand]",
      pageUrl: page?.url ?? null,
      pageTitle: page?.title ?? null,
      competitors: competitors.map((row) => row.name),
    }),
  };
}

/** What the message calls the brand: the website for a project named "Default". */
export function outreachBrand(project: {
  name: string;
  brandName: string | null;
  domain: string | null;
}): string {
  const name = ownBrandName(project);
  return project.domain
    ? aiBrandLabel({ name, domain: project.domain, own: true })
    : name;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
