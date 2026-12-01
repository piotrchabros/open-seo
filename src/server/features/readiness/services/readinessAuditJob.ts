import { env, type WorkflowStep } from "cloudflare:workers";
import { ReadinessRepository } from "@/server/features/readiness/repositories/ReadinessRepository";
import { releaseAllowance } from "@/server/billing/allowances";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { RenderedPageService } from "@/server/lib/audit/rendered-page";
import {
  lockRenderingCredits,
  settleRenderingLocks,
  type RenderingLock,
} from "@/server/lib/audit/rendering-billing";
import { AppError } from "@/server/lib/errors";
import { getContextFetch } from "@/server/lib/provider-access";
import { runReadinessChecks } from "@/server/lib/readiness/checks";
import {
  fetchReadinessPage,
  fetchRobotsTxt,
} from "@/server/lib/readiness/fetchPage";
import { extractJsonLdNodes } from "@/server/lib/schema-org/extract";
import { pgStep } from "@/server/workflows/pgStep";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import {
  estimateRenderingCredits,
  type RenderUsage,
} from "@/shared/audit-rendering";

// Fetching a page is free, so a step may retry.
const FREE_STEP = {
  retries: { limit: 2, delay: "10 seconds" as const },
  timeout: "2 minutes" as const,
};

// A render is paid, so it must not repeat.
const SINGLE_ATTEMPT = {
  retries: { limit: 0, delay: "1 second" as const },
  timeout: "2 minutes" as const,
};

export const JS_SHELL_ERROR =
  "The page builds its content with JavaScript, so it could not be checked.";
const STOPPED_ERROR = "The audit stopped before this URL was checked.";

/** Rendered HTML of a JavaScript-shell page, or null when no renderer exists, credits ran out or rendering failed. A hosted hold is settled before this returns: unused credits go back, and provider attempts are billed as the site audit bills them. */
async function renderShell(
  url: string,
  customer: BillingCustomerContext,
  auditId: string,
): Promise<string | null> {
  const contextFetch = await getContextFetch();
  if (!env.BROWSER && !contextFetch) return null;
  let locks: RenderingLock[];
  try {
    // Self-host: no locks (unmetered). Hosted: hold Context's worst case for one page.
    locks = await lockRenderingCredits({
      customer,
      auditId,
      maxPages: 1,
      credits: estimateRenderingCredits(1).high,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "INSUFFICIENT_CREDITS") {
      return null;
    }
    throw error;
  }
  const usage: RenderUsage = { cloudflareAttempts: 0, contextCredits: 0 };
  try {
    return (
      await RenderedPageService.renderPage(url, {
        browser: env.BROWSER,
        contextFetch,
        auditId,
        usage,
      })
    ).html;
  } catch {
    return null;
  } finally {
    if (locks.length > 0) {
      await settleRenderingLocks({ customer, auditId, locks, usage });
    }
  }
}

/** Checks each URL of a queued audit in its own step; a URL that could not be checked gives its allowance unit back. */
export async function runReadinessAuditJob(
  {
    projectId,
    organizationId,
    subjectId: auditId,
    customer,
  }: Pick<
    GrowthJobParams,
    "projectId" | "organizationId" | "subjectId" | "customer"
  >,
  step: WorkflowStep,
): Promise<void> {
  const release = (subjectId: string) =>
    releaseAllowance({
      organizationId,
      allowance: "readiness_url",
      subjectId,
    });
  const saveUnreachable = async (resultId: string, error: string) => {
    await ReadinessRepository.saveResult(projectId, {
      resultId,
      status: "unreachable",
      error,
      readingAge: null,
      questionRatio: null,
      passed: null,
      applicable: null,
      checks: [],
    });
    await release(resultId);
  };

  try {
    const started = await pgStep(step, "start", FREE_STEP, () =>
      ReadinessRepository.markRunning(projectId, auditId),
    );
    if (!started) return;

    const pending = started.results.filter((r) => r.status === "pending");
    // Checks the page's HTML; a JavaScript shell is left for the caller to render.
    const checkPage = async (
      resultId: string,
      page: {
        html: string;
        finalUrl: string;
        status: number;
        xRobotsTag: string | null;
      },
    ) => {
      const [{ analyzeHtml }, { extractPageSignals }] = await Promise.all([
        import("@/server/lib/audit/page-analyzer"),
        import("@/server/lib/readiness/pageSignals"),
      ]);
      const analysis = analyzeHtml(page.html, page.finalUrl, page.status, 0);
      if (analysis.javascriptShell) return "shell";
      const robotsTxt = await fetchRobotsTxt(new URL(page.finalUrl).origin);
      const outcome = runReadinessChecks({
        url: page.finalUrl,
        analysis,
        signals: extractPageSignals(page.html),
        jsonLd: extractJsonLdNodes(analysis.jsonLdScripts).nodes,
        robotsTxt,
        xRobotsTag: page.xRobotsTag,
        languageCode: started.languageCode,
      });
      await ReadinessRepository.saveResult(projectId, {
        resultId,
        status: "checked",
        error: null,
        readingAge: outcome.readingAge,
        questionRatio: outcome.questionRatio,
        passed: outcome.passed,
        applicable: outcome.applicable,
        checks: outcome.checks,
      });
      return "checked";
    };

    for (const [i, result] of pending.entries()) {
      // Metadata only: a step result is capped, so the HTML is never returned.
      const shell = await pgStep(step, `check-${i}`, FREE_STEP, async () => {
        const page = await fetchReadinessPage(result.url);
        if (!page.ok) {
          await saveUnreachable(result.id, page.error);
          return null;
        }
        if ((await checkPage(result.id, page)) === "checked") return null;
        return {
          finalUrl: page.finalUrl,
          status: page.status,
          xRobotsTag: page.xRobotsTag,
        };
      });
      if (!shell) continue;

      await pgStep(step, `render-${i}`, SINGLE_ATTEMPT, async () => {
        const html = await renderShell(shell.finalUrl, customer, auditId);
        const outcome =
          html && (await checkPage(result.id, { ...shell, html }));
        if (outcome !== "checked") {
          await saveUnreachable(result.id, JS_SHELL_ERROR);
        }
        return null;
      });
    }

    await pgStep(step, "complete", FREE_STEP, async () => {
      await ReadinessRepository.completeAudit(projectId, auditId, {
        status: "completed",
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - new Date(started.createdAt).getTime(),
      });
      return null;
    });
  } catch (error) {
    await pgStep(step, "fail", FREE_STEP, async () => {
      const unchecked = await ReadinessRepository.failPendingResults(
        projectId,
        auditId,
        STOPPED_ERROR,
      );
      await Promise.all(unchecked.map(release));
      await ReadinessRepository.completeAudit(projectId, auditId, {
        status: "failed",
        completedAt: new Date().toISOString(),
        durationMs: null,
      });
      return null;
    });
    throw error;
  }
}
