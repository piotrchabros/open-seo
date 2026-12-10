import { detectUrlTemplate, canonicalUrlKey } from "./url-utils";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { createDataforseoClient } from "@/server/lib/dataforseo";
import type { LighthouseResult, LighthouseStrategy } from "./types";
import type { PageFetchClass } from "@/shared/audit-fetch-class";
import { putBytesToR2, putTextToR2 } from "@/server/lib/r2";
import { lighthousePayloadKey } from "./lighthouseKeys";
import type { LighthouseScreenshot } from "@/server/lib/dataforseoLighthousePayload";

interface LighthouseSamplePage {
  url: string;
  statusCode: number;
  fetchClass: PageFetchClass;
}

function canonicalUrlKeyWithoutTrailingSlash(url: string): string {
  const parsed = new URL(canonicalUrlKey(url));
  if (parsed.pathname !== "/") {
    parsed.pathname = parsed.pathname.replace(/\/$/, "");
  }
  return parsed.toString();
}

type LighthouseFetchResult = {
  result: LighthouseResult;
  payloadJson: string | null;
};

/** A check that produced no payload — provider error, or a failed fetch step. */
export function failedLighthouseFetch(
  url: string,
  pageId: string,
  strategy: "mobile" | "desktop",
  errorMessage: string,
): LighthouseFetchResult {
  return {
    result: {
      url,
      pageId,
      strategy,
      performanceScore: null,
      accessibilityScore: null,
      bestPracticesScore: null,
      seoScore: null,
      lcpMs: null,
      cls: null,
      inpMs: null,
      ttfbMs: null,
      errorMessage,
    },
    payloadJson: null,
  };
}

// The provider's Chrome could not load the page this time: an error page
// (CHROME_INTERSTITIAL_ERROR is what an empty 500 shows), a failed or hung
// document request. A site with intermittent server errors fails some checks
// and passes on the next try, and the provider does not charge a failed check.
const RETRIED_RUNTIME_ERRORS = [
  "CHROME_INTERSTITIAL_ERROR",
  "ERRORED_DOCUMENT_REQUEST",
  "FAILED_DOCUMENT_REQUEST",
  "PAGE_HUNG",
  "PROTOCOL_TIMEOUT",
  "NO_FCP",
];
const RUNTIME_ERROR_RETRY_DELAY_MS = 15_000;

function isRetriedRuntimeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return RETRIED_RUNTIME_ERRORS.some((code) => message.includes(code));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function storeScreenshot(
  key: string,
  screenshot: LighthouseScreenshot,
): Promise<void> {
  const match = /^data:(image\/[a-z]+);base64,/.exec(screenshot.dataUrl);
  if (!match) return;
  try {
    await putBytesToR2(
      key,
      Buffer.from(screenshot.dataUrl.slice(match[0].length), "base64"),
      match[1],
      // The crops clamp to the image, which is in CSS pixels.
      { width: String(screenshot.width), height: String(screenshot.height) },
    );
  } catch (error) {
    // The screenshot only illustrates the report; the check itself stands.
    console.warn(`[lighthouse] screenshot not stored: ${String(error)}`);
  }
}

export async function fetchLighthouseResult(
  url: string,
  pageId: string,
  strategy: "mobile" | "desktop",
  billingCustomer: BillingCustomerContext,
  screenshotKey?: string,
): Promise<LighthouseFetchResult> {
  const dataforseo = createDataforseoClient(billingCustomer);
  try {
    const live = () => dataforseo.lighthouse.live({ url, strategy });
    const { screenshot, ...data } = await live().catch(async (error) => {
      if (!isRetriedRuntimeError(error)) throw error;
      await sleep(RUNTIME_ERROR_RETRY_DELAY_MS);
      return live();
    });
    if (screenshot && screenshotKey)
      await storeScreenshot(screenshotKey, screenshot);

    return {
      result: {
        url,
        pageId,
        strategy,
        performanceScore: data.scores.performance,
        accessibilityScore: data.scores.accessibility,
        bestPracticesScore: data.scores["best-practices"],
        seoScore: data.scores.seo,
        lcpMs: data.metrics.largestContentfulPaint.numericValue,
        cls: data.metrics.cumulativeLayoutShift.numericValue,
        inpMs: data.metrics.interactionToNextPaint.numericValue,
        ttfbMs: data.metrics.serverResponseTime.numericValue,
      },
      payloadJson: JSON.stringify(data),
    };
  } catch (error) {
    const failed = error instanceof Error ? error : new Error(String(error));
    // Lighthouse runtime errors (ERRORED_DOCUMENT_REQUEST, NOT_HTML, NO_FCP) mean the
    // tenant's page didn't load for the provider's Chrome. The failure is already
    // surfaced on the audit row, so there is nothing for us to act on.
    const log = failed.message.includes(
      "Lighthouse encountered an error with the following code",
    )
      ? console.warn
      : console.error;
    log(`Lighthouse failed for ${url} (${strategy}): ${failed.message}`);
    return failedLighthouseFetch(url, pageId, strategy, failed.message);
  }
}

export async function storeLighthouseResult(input: {
  projectId: string;
  auditId: string;
  fetched: LighthouseFetchResult;
}): Promise<LighthouseResult> {
  if (!input.fetched.payloadJson) {
    return input.fetched.result;
  }

  const { pageId, strategy } = input.fetched.result;
  const key = lighthousePayloadKey({
    projectId: input.projectId,
    auditId: input.auditId,
    pageId,
    strategy,
  });
  const uploaded = await putTextToR2(key, input.fetched.payloadJson);

  return {
    ...input.fetched.result,
    r2Key: uploaded.key,
    payloadSizeBytes: uploaded.sizeBytes,
  };
}

/**
 * Select which pages to run Lighthouse on, based on the chosen strategy.
 */
export function selectLighthouseSample(
  pages: LighthouseSamplePage[],
  startUrl: string,
  strategy: LighthouseStrategy,
): string[] {
  if (strategy === "none") return [];

  // Only consider pages that loaded successfully. A bot challenge can answer
  // 200, and a paid Lighthouse check of it measures the challenge.
  const validPages = pages.filter(
    (p) => p.statusCode >= 200 && p.statusCode < 300 && p.fetchClass === "ok",
  );

  // strategy === "auto": homepage + 1 per URL pattern, capped at 10
  const selected = new Set<string>();

  // Always include the start URL / homepage. Prefer an exact canonical match
  // so distinct 2xx `/path` and `/path/` pages stay distinct, then tolerate a
  // trailing-slash redirect when the exact start URL was not crawled as 2xx.
  const startKey = canonicalUrlKey(startUrl);
  const startPage =
    validPages.find((p) => canonicalUrlKey(p.url) === startKey) ??
    validPages.find(
      (p) =>
        canonicalUrlKeyWithoutTrailingSlash(p.url) ===
        canonicalUrlKeyWithoutTrailingSlash(startUrl),
    );
  if (startPage) selected.add(startPage.url);

  // Group by URL template pattern
  const templateGroups = new Map<string, LighthouseSamplePage>();
  if (startPage) {
    templateGroups.set(
      detectUrlTemplate(new URL(startPage.url).pathname),
      startPage,
    );
  }
  for (const page of validPages) {
    if (selected.has(page.url)) continue;
    const template = detectUrlTemplate(new URL(page.url).pathname);
    if (!templateGroups.has(template)) {
      templateGroups.set(template, page);
    }
  }

  // Add one page per template group
  for (const [, page] of templateGroups) {
    if (selected.size >= 10) break;
    selected.add(page.url);
  }

  return Array.from(selected);
}
