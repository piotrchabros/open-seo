import type { WorkflowStep } from "cloudflare:workers";
import { ownedAiDomain } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import { AuditRepository } from "@/server/features/audit/repositories/AuditRepository";
import {
  JS_SHELL_ERROR,
  renderShell,
} from "@/server/lib/readiness/renderShell";
import { refreshRecommendationsQuietly } from "@/server/features/content/services/contentRecommendations";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";
import { claimAllowance, releaseAllowance } from "@/server/billing/allowances";
import { discoverSitemapEntries } from "@/server/lib/audit/discovery";
import { isCrawlableUrl } from "@/server/lib/audit/url-policy";
import { AppError } from "@/server/lib/errors";
import { isHome } from "@/server/lib/readiness/checks";
import { fetchReadinessPage } from "@/server/lib/readiness/fetchPage";
import {
  extractJsonLdNodes,
  validateJsonLd,
} from "@/server/lib/schema-org/extract";
import {
  matchesType,
  recommendationTypeFor,
} from "@/server/lib/schema-org/rules";
import { pgStep } from "@/server/workflows/pgStep";
import { FREE_STEP, SINGLE_ATTEMPT } from "@/server/workflows/stepConfigs";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { AuditStatus } from "@/shared/audit-status";
import {
  SCHEMA_OPEN_STAGES,
  type SchemaGeneratableType,
  type SchemaHistoryPage,
  type SchemaReasonKey,
  type SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";

const SITE_MAX_PAGES = 50;
const AUDIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const CHECK_STOPPED_ERROR =
  "The check stopped before this page was checked.";

const domainOf = (url: string) =>
  new URL(url).hostname.toLowerCase().replace(/^www\./, "");

/** The page has a node of this type and none of its required properties are missing. */
const passes = (page: SchemaHistoryPage, type: SchemaGeneratableType) =>
  page.types.some((t) => matchesType(type, t)) &&
  !page.issues.some(
    (i) => i.severity === "critical" && matchesType(type, i.type),
  );

const keyOf = (type: string, pageUrl: string | null) =>
  `${type}\n${pageUrl ?? ""}`;

const isOpen = (stage: SchemaRecommendationStage) =>
  SCHEMA_OPEN_STAGES.some((s) => s === stage);

/**
 * Sitemap URLs (nested indexes followed), else the same-origin followed links
 * on the root page (one hop). Bounded by SITE_MAX_PAGES here and by the
 * allowance in the claim step.
 */
async function discoverSitePages(rootUrl: string): Promise<string[]> {
  const fromSitemap = await discoverSitemapEntries(new URL(rootUrl).origin, {
    maxUrls: SITE_MAX_PAGES,
  });
  if (fromSitemap.length > 0) return fromSitemap.map((entry) => entry.url);

  // Validated against private hosts, as is every redirect hop.
  const page = await fetchReadinessPage(rootUrl);
  if (!page.ok) return [];
  const { analyzeHtml } = await import("@/server/lib/audit/page-analyzer");
  return analyzeHtml(page.html, page.finalUrl, page.status, 0)
    .links.filter(
      (link) =>
        link.isInternal && !link.isNofollow && isCrawlableUrl(link.targetUrl),
    )
    .map((link) => link.targetUrl)
    .slice(0, SITE_MAX_PAGES);
}

/**
 * Reads the JSON-LD of one page or up to 50 pages of a site, one step per
 * page, then resolves the recommendations it finds deployed and raises new
 * ones. In site mode each page beyond the root claims an allowance unit; a
 * page that could not be checked gives its unit back. Every page has a pending
 * row until it is checked, so a check that stops leaves none unaccounted for.
 * Page mode also reads the domain's home page (no allowance) so site-wide recommendations are
 * judged against the site, not just the one page. Site-wide recommendations are
 * raised only for the project's own domain or a subdomain of it. A JavaScript-shell page is
 * rendered in its own single-attempt step, which holds rendering credits on
 * hosted installs.
 */
export async function runSchemaCheckJob(
  {
    projectId,
    organizationId,
    subjectId: checkId,
    customer,
    rootPageId,
  }: Pick<
    GrowthJobParams,
    "projectId" | "organizationId" | "subjectId" | "customer"
  > & {
    rootPageId: string;
  },
  step: WorkflowStep,
): Promise<void> {
  const release = (subjectId: string) =>
    releaseAllowance({
      organizationId,
      allowance: "schema_site_page",
      subjectId,
    });
  const saveUnreachable = async (
    page: { id: string; url: string },
    error: string,
  ) => {
    await SchemaMarkupRepository.savePage(projectId, checkId, {
      id: page.id,
      url: page.url,
      status: "unreachable",
      error,
      types: [],
      issues: [],
    });
    await release(page.id);
  };
  // Saves the page's JSON-LD; a JavaScript shell is left for the caller to render.
  const checkPage = async (
    page: { id: string; url: string },
    fetched: { html: string; finalUrl: string; status: number },
  ) => {
    const { analyzeHtml } = await import("@/server/lib/audit/page-analyzer");
    const analysis = analyzeHtml(
      fetched.html,
      fetched.finalUrl,
      fetched.status,
      0,
    );
    if (analysis.javascriptShell) return "shell";
    const { types, issues } = validateJsonLd(
      extractJsonLdNodes(analysis.jsonLdScripts),
    );
    const status =
      types.length === 0 && issues.length === 0
        ? "no_schema"
        : issues.some((issue) => issue.severity !== "recommended")
          ? "has_issues"
          : "ok";
    // The page keeps the URL it was asked for, so a re-check of the same
    // URL finds it even after redirects.
    await SchemaMarkupRepository.savePage(projectId, checkId, {
      id: page.id,
      url: page.url,
      status,
      error: null,
      types,
      issues,
    });
    return "checked";
  };
  try {
    const started = await pgStep(step, "start", FREE_STEP, () =>
      SchemaMarkupRepository.markRunning(projectId, checkId),
    );
    if (!started) return;

    const discovered = await pgStep(step, "discover", FREE_STEP, async () => {
      let found: string[] = [];
      if (started.mode === "site") {
        const audit = await AuditRepository.getLatestAuditForProject(projectId);
        const auditIsFresh =
          audit?.status === AuditStatus.Completed &&
          audit.completedAt !== null &&
          Date.now() - Date.parse(audit.completedAt) <= AUDIT_MAX_AGE_MS &&
          domainOf(audit.startUrl) === started.domain;
        found = auditIsFresh
          ? (await AuditRepository.getPagesForAudit(audit.id))
              .filter(
                (p) =>
                  p.statusCode !== null &&
                  p.statusCode >= 200 &&
                  p.statusCode < 300,
              )
              .map((p) => p.url)
          : await discoverSitePages(started.rootUrl);
      } else if (!isHome(new URL(started.rootUrl))) {
        // Site-wide recommendations are judged on the home page too, so a
        // re-check from a deep page does not miss markup that lives there.
        found = [`${new URL(started.rootUrl).origin}/`];
      }
      const urls = [...new Set([started.rootUrl, ...found])].slice(
        0,
        SITE_MAX_PAGES,
      );
      const pages = urls.map((url, i) => ({
        id: i === 0 ? rootPageId : crypto.randomUUID(),
        url,
      }));
      await SchemaMarkupRepository.replacePendingPages(
        projectId,
        checkId,
        rootPageId,
        pages.slice(1),
      );
      return pages;
    });

    // The service claimed the root page's unit before starting the job; stop
    // at the first page the month's allowance no longer covers.
    const admitted =
      started.mode === "site"
        ? await pgStep(step, "claim", SINGLE_ATTEMPT, async () => {
            const pages = discovered.slice(0, 1);
            for (const page of discovered.slice(1)) {
              try {
                await claimAllowance({
                  organizationId,
                  allowance: "schema_site_page",
                  subjectIds: [page.id],
                });
              } catch (error) {
                if (
                  error instanceof AppError &&
                  error.code === "ALLOWANCE_EXHAUSTED"
                )
                  break;
                throw error;
              }
              pages.push(page);
            }
            await SchemaMarkupRepository.deletePages(
              projectId,
              checkId,
              discovered.slice(pages.length).map((p) => p.id),
            );
            return pages;
          })
        : discovered;

    for (const [i, page] of admitted.entries()) {
      // Metadata only: a step result is capped, so the HTML is never returned.
      const shell = await pgStep(step, `page-${i}`, FREE_STEP, async () => {
        const fetched = await fetchReadinessPage(page.url);
        if (!fetched.ok) {
          await saveUnreachable(page, fetched.error);
          return null;
        }
        if ((await checkPage(page, fetched)) === "checked") return null;
        return { finalUrl: fetched.finalUrl, status: fetched.status };
      });
      if (!shell) continue;

      await pgStep(step, `render-${i}`, SINGLE_ATTEMPT, async () => {
        const html = await renderShell(shell.finalUrl, customer, checkId);
        const outcome = html && (await checkPage(page, { ...shell, html }));
        if (outcome !== "checked") await saveUnreachable(page, JS_SHELL_ERROR);
        return null;
      });
    }

    await pgStep(step, "recommend", FREE_STEP, async () => {
      const [pages, existing, project] = await Promise.all([
        SchemaMarkupRepository.listPages(projectId, checkId),
        SchemaMarkupRepository.listRecommendations(projectId, {
          domain: started.domain,
          includeDismissed: true,
        }),
        ProjectRepository.getProjectById(projectId),
      ]);
      // Organization/WebSite describe the project's own site; another domain
      // checked in this project only gets its page findings.
      const ownSite =
        !!project?.domain && ownedAiDomain(started.domain, project.domain);
      const checked = pages.filter(
        (p) => p.status !== "unreachable" && p.status !== "pending",
      );
      const now = new Date().toISOString();

      // A page recommendation is judged on its own page, a site one on every
      // checked page (page mode includes the home page); a recommendation
      // whose page was not checked stays as is.
      const blocked = new Set<string>();
      for (const rec of existing) {
        const key = keyOf(rec.schemaType, rec.pageUrl);
        if (!isOpen(rec.stage)) {
          if (rec.stage === "dismissed") blocked.add(key);
          continue;
        }
        const targets = rec.pageUrl
          ? checked.filter((p) => p.url === rec.pageUrl)
          : checked;
        if (targets.some((p) => passes(p, rec.schemaType))) {
          await SchemaMarkupRepository.transitionRecommendation(
            projectId,
            rec.id,
            SCHEMA_OPEN_STAGES,
            { stage: "resolved", resolvedAt: now },
          );
          continue;
        }
        blocked.add(key);
        if (targets.length > 0 && rec.stage === "recheck") {
          await SchemaMarkupRepository.transitionRecommendation(
            projectId,
            rec.id,
            ["recheck"],
            { stage: "deploy" },
          );
        }
      }

      const candidates: {
        schemaType: SchemaGeneratableType;
        pageUrl: string | null;
        priority: number;
        reasonKey: SchemaReasonKey;
      }[] = [];
      if (ownSite && checked.length > 0) {
        if (!checked.some((p) => passes(p, "Organization")))
          candidates.push({
            schemaType: "Organization",
            pageUrl: null,
            priority: 5,
            reasonKey: "missing_organization",
          });
        if (!checked.some((p) => passes(p, "WebSite")))
          candidates.push({
            schemaType: "WebSite",
            pageUrl: null,
            priority: 4,
            reasonKey: "missing_website",
          });
      }
      for (const page of checked) {
        if (!isHome(new URL(page.url)) && !passes(page, "BreadcrumbList"))
          candidates.push({
            schemaType: "BreadcrumbList",
            pageUrl: page.url,
            priority: 2,
            reasonKey: "missing_breadcrumb",
          });
        for (const issue of page.issues) {
          if (issue.severity !== "critical") continue;
          const schemaType = recommendationTypeFor(issue.type);
          // Site-wide types are raised above; other types stay in history.
          if (
            !schemaType ||
            schemaType === "Organization" ||
            schemaType === "WebSite"
          )
            continue;
          candidates.push({
            schemaType,
            pageUrl: page.url,
            priority: 4,
            reasonKey: "critical_issues",
          });
        }
      }

      const rows = candidates
        .filter((c) => {
          const key = keyOf(c.schemaType, c.pageUrl);
          if (blocked.has(key)) return false;
          blocked.add(key);
          return true;
        })
        .map((c) => ({
          ...c,
          id: crypto.randomUUID(),
          projectId,
          domain: started.domain,
          scope: c.pageUrl ? ("page" as const) : ("site" as const),
          sourceCheckId: checkId,
          createdAt: now,
          updatedAt: now,
        }));
      await SchemaMarkupRepository.insertRecommendations(rows);
      return null;
    });

    await pgStep(step, "complete", FREE_STEP, async () => {
      await SchemaMarkupRepository.completeCheck(projectId, checkId, {
        status: "completed",
        completedAt: new Date().toISOString(),
      });
      return null;
    });
    await pgStep(step, "content-recommendations", FREE_STEP, () =>
      refreshRecommendationsQuietly(projectId),
    );
  } catch (error) {
    await pgStep(step, "fail", FREE_STEP, async () => {
      // Releasing a page that never claimed a unit is a no-op.
      const unchecked = await SchemaMarkupRepository.failPendingPages(
        projectId,
        checkId,
        CHECK_STOPPED_ERROR,
      );
      await Promise.all(unchecked.map(release));
      await SchemaMarkupRepository.completeCheck(projectId, checkId, {
        status: "failed",
        completedAt: new Date().toISOString(),
      });
      return null;
    });
    throw error;
  }
}
