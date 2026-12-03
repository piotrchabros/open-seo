import { runReadinessChecks } from "@/server/lib/readiness/checks";
import { fetchRobotsTxt } from "@/server/lib/readiness/fetchPage";
import { extractJsonLdNodes } from "@/server/lib/schema-org/extract";

/** Runs the readiness checks on a page's HTML; "shell" when it needs JavaScript to show its content. */
export async function checkReadinessHtml(
  page: {
    html: string;
    finalUrl: string;
    status: number;
    xRobotsTag: string | null;
  },
  languageCode: string,
): Promise<ReturnType<typeof runReadinessChecks> | "shell"> {
  const [{ analyzeHtml }, { extractPageSignals }] = await Promise.all([
    import("@/server/lib/audit/page-analyzer"),
    import("@/server/lib/readiness/pageSignals"),
  ]);
  const analysis = analyzeHtml(page.html, page.finalUrl, page.status, 0);
  if (analysis.javascriptShell) return "shell";
  const robotsTxt = await fetchRobotsTxt(new URL(page.finalUrl).origin);
  return runReadinessChecks({
    url: page.finalUrl,
    analysis,
    signals: extractPageSignals(page.html),
    jsonLd: extractJsonLdNodes(analysis.jsonLdScripts).nodes,
    robotsTxt,
    xRobotsTag: page.xRobotsTag,
    languageCode,
  });
}
