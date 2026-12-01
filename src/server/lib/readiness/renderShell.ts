import { env } from "cloudflare:workers";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { RenderedPageService } from "@/server/lib/audit/rendered-page";
import {
  lockRenderingCredits,
  settleRenderingLocks,
  type RenderingLock,
} from "@/server/lib/audit/rendering-billing";
import { AppError } from "@/server/lib/errors";
import { getContextFetch } from "@/server/lib/provider-access";
import {
  estimateRenderingCredits,
  type RenderUsage,
} from "@/shared/audit-rendering";

export const JS_SHELL_ERROR =
  "The page builds its content with JavaScript, so it could not be checked.";

/** Rendered HTML of a JavaScript-shell page, or null when no renderer exists, credits ran out or rendering failed. A hosted hold is settled before this returns: unused credits go back, and provider attempts are billed as the site audit bills them. */
export async function renderShell(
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
