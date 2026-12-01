import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import {
  claimAllowance,
  getAllowanceUsage,
  releaseAllowance,
} from "@/server/billing/allowances";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ProjectProfileService } from "@/server/features/project-profile/services/ProjectProfileService";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";
import { normalizeAndValidateStartUrl } from "@/server/lib/audit/url-policy";
import { AppError } from "@/server/lib/errors";
import { fetchReadinessPage } from "@/server/lib/readiness/fetchPage";
import {
  generateArticle,
  generateBreadcrumb,
  generateFaq,
  generateOrganization,
  generateWebSite,
  instructionsFor,
  type GeneratedMarkup,
} from "@/server/lib/schema-org/generate";
import { startGrowthJob } from "@/server/workflows/growthJobs";
import { ownBrandName } from "@/shared/ai-visibility";
import {
  SCHEMA_OPEN_STAGES,
  type SchemaCheckMode,
  type SchemaGeneratableType,
  type SchemaOverview,
  type SchemaPageStatus,
  type SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";

type Customer = BillingCustomerContext & { projectId: string };

const ALLOWANCE = "schema_site_page";

const domainOf = (url: string) =>
  new URL(url).hostname.toLowerCase().replace(/^www\./, "");

const isOpen = (stage: SchemaRecommendationStage) =>
  SCHEMA_OPEN_STAGES.some((s) => s === stage);

/** Creates a check and starts its job; only site mode claims an allowance unit, for the root page. */
async function startCheck(input: {
  customer: Customer;
  mode: SchemaCheckMode;
  url: string;
}) {
  const { customer, mode } = input;
  const { projectId, organizationId } = customer;
  const rootUrl = await normalizeAndValidateStartUrl(input.url);
  const checkId = crypto.randomUUID();
  const rootPageId = crypto.randomUUID();
  const release = () =>
    releaseAllowance({
      organizationId,
      allowance: ALLOWANCE,
      subjectId: rootPageId,
    });

  if (mode === "site") {
    await claimAllowance({
      organizationId,
      allowance: ALLOWANCE,
      subjectIds: [rootPageId],
    });
  }

  try {
    await SchemaMarkupRepository.createCheck({
      id: checkId,
      projectId,
      mode,
      rootUrl,
      domain: domainOf(rootUrl),
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    await release();
    throw error;
  }

  try {
    await startGrowthJob(env, {
      kind: "schemaCheck",
      projectId,
      organizationId,
      subjectId: checkId,
      rootPageId,
      customer,
    });
  } catch (error) {
    await release();
    await SchemaMarkupRepository.completeCheck(projectId, checkId, {
      status: "failed",
      completedAt: new Date().toISOString(),
    });
    throw error;
  }

  return { checkId };
}

async function getOverview(input: {
  projectId: string;
  organizationId: string;
  result?: SchemaPageStatus;
  type?: string;
}): Promise<SchemaOverview> {
  const { result, type } = input;
  const [usage, recommendations, checks] = await Promise.all([
    getAllowanceUsage(input.organizationId, ALLOWANCE),
    SchemaMarkupRepository.listRecommendations(input.projectId),
    SchemaMarkupRepository.listChecks(input.projectId),
  ]);

  const filtered = result !== undefined || type !== undefined;
  const history = checks
    .map((check) => ({
      ...check,
      pages: check.pages.filter(
        (p) =>
          (result === undefined || p.status === result) &&
          (type === undefined || p.types.includes(type)),
      ),
    }))
    .filter((check) => !filtered || check.pages.length > 0);

  // Open recommendations first, highest priority first; the rest keep the
  // repository's most-recently-updated order.
  const sorted = sortBy(recommendations, (rec) => (isOpen(rec.stage) ? 0 : 1), [
    (rec) => (isOpen(rec.stage) ? rec.priority : 0),
    "desc",
  ]);

  return {
    usage,
    recommendations: sorted.map((rec) => ({
      id: rec.id,
      domain: rec.domain,
      schemaType: rec.schemaType,
      scope: rec.scope,
      pageUrl: rec.pageUrl,
      stage: rec.stage,
      priority: rec.priority,
      reasonKey: rec.reasonKey,
      sourceCheckId: rec.sourceCheckId,
      generatedMarkup: rec.generatedMarkup,
      // Instructions are not stored; a site-wide type ignores the URL.
      instructions: rec.generatedMarkup
        ? instructionsFor(
            rec.schemaType,
            rec.pageUrl ?? `https://${rec.domain}/`,
          )
        : [],
      deployedAt: rec.deployedAt,
      resolvedAt: rec.resolvedAt,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    })),
    history,
  };
}

async function buildMarkup(
  projectId: string,
  type: SchemaGeneratableType,
  targetUrl: string,
): Promise<GeneratedMarkup> {
  const project = await ProjectRepository.getProjectById(projectId);
  if (!project) throw new AppError("NOT_FOUND");
  const site = {
    name: ownBrandName(project),
    url: `${new URL(targetUrl).origin}/`,
  };

  if (type === "Organization") {
    return generateOrganization(
      await ProjectProfileService.getProfile(projectId),
      site,
    );
  }
  if (type === "WebSite") return generateWebSite(site);
  if (type === "BreadcrumbList") return generateBreadcrumb(targetUrl);

  const page = await fetchReadinessPage(targetUrl);
  if (!page.ok) throw new AppError("VALIDATION_ERROR", page.error);
  if (type === "FAQPage") {
    const { extractPageSignals } =
      await import("@/server/lib/readiness/pageSignals");
    return generateFaq(extractPageSignals(page.html), targetUrl);
  }
  const [{ analyzeHtml }, profile] = await Promise.all([
    import("@/server/lib/audit/page-analyzer"),
    ProjectProfileService.getProfile(projectId),
  ]);
  return generateArticle(
    analyzeHtml(page.html, page.finalUrl, page.status, 0),
    targetUrl,
    { ...site, logoUrl: profile.logoUrl },
  );
}

/** Generates markup for a recommendation and moves it to the deploy stage. */
async function generateMarkup(input: {
  projectId: string;
  recommendationId: string;
}): Promise<GeneratedMarkup> {
  const { projectId, recommendationId } = input;
  const rec = await SchemaMarkupRepository.getRecommendation(
    projectId,
    recommendationId,
  );
  if (!rec) throw new AppError("NOT_FOUND");

  const generated = await buildMarkup(
    projectId,
    rec.schemaType,
    rec.pageUrl ?? rec.sourceRootUrl,
  );
  const moved = await SchemaMarkupRepository.transitionRecommendation(
    projectId,
    recommendationId,
    ["generate", "deploy"],
    { stage: "deploy", generatedMarkup: generated.markup },
  );
  if (!moved) throw new AppError("CONFLICT");
  return generated;
}

/** Generates markup without a recommendation; the URL defaults to the project's home page. */
async function generateForType(input: {
  projectId: string;
  type: SchemaGeneratableType;
  url?: string;
}): Promise<GeneratedMarkup> {
  let url = input.url;
  if (!url) {
    const project = await ProjectRepository.getProjectById(input.projectId);
    if (!project) throw new AppError("NOT_FOUND");
    if (!project.domain) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Add a website to this project or pass a URL.",
      );
    }
    url = `https://${project.domain}/`;
  }
  const targetUrl = await normalizeAndValidateStartUrl(url);
  return buildMarkup(input.projectId, input.type, targetUrl);
}

/** Moves a recommendation to re-check and starts a page check of its target. */
async function markDeployed(input: {
  customer: Customer;
  recommendationId: string;
}) {
  const { customer, recommendationId } = input;
  const { projectId } = customer;
  const rec = await SchemaMarkupRepository.getRecommendation(
    projectId,
    recommendationId,
  );
  if (!rec) throw new AppError("NOT_FOUND");
  const moved = await SchemaMarkupRepository.transitionRecommendation(
    projectId,
    recommendationId,
    ["deploy"],
    { stage: "recheck", deployedAt: new Date().toISOString() },
  );
  if (!moved) throw new AppError("CONFLICT");

  try {
    return await startCheck({
      customer,
      mode: "page",
      url: rec.pageUrl ?? rec.sourceRootUrl,
    });
  } catch (error) {
    await SchemaMarkupRepository.transitionRecommendation(
      projectId,
      recommendationId,
      ["recheck"],
      { stage: "deploy" },
    );
    throw error;
  }
}

async function dismiss(input: { projectId: string; recommendationId: string }) {
  const rec = await SchemaMarkupRepository.transitionRecommendation(
    input.projectId,
    input.recommendationId,
    SCHEMA_OPEN_STAGES,
    { stage: "dismissed" },
  );
  if (!rec) throw new AppError("NOT_FOUND");
}

export const SchemaMarkupService = {
  startCheck,
  getOverview,
  generateMarkup,
  generateForType,
  markDeployed,
  dismiss,
};
