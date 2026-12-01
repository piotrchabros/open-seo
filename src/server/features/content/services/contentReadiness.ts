import { marked } from "marked";
import {
  runReadinessChecks,
  READINESS_FIX_TEXT,
} from "@/server/lib/readiness/checks";
import type {
  ReadinessCheck,
  ReadinessCheckRow,
} from "@/types/schemas/readiness";

// Only the checks a Markdown body decides. howto/faq/breadcrumb/organization need JSON-LD,
// crawl needs robots data, and authority needs author/date markup, so on Markdown they say nothing.
const CONTENT_READINESS_CHECKS = [
  "structure",
  "style",
] as const satisfies readonly ReadinessCheck[];

const CONTENT_URL = "https://content.invalid/article";

export async function checkMarkdownReadiness(
  markdown: string,
  languageCode: string,
): Promise<{
  checks: ReadinessCheckRow[];
  passed: number;
  applicable: number;
}> {
  // Synchronous parse: marked is pure JS, so it runs in a Worker without Node APIs.
  const body = marked.parse(markdown, { async: false });
  const html = `<!doctype html><html><body>${body}</body></html>`;
  const [{ analyzeHtml }, { extractPageSignals }] = await Promise.all([
    import("@/server/lib/audit/page-analyzer"),
    import("@/server/lib/readiness/pageSignals"),
  ]);
  const outcome = runReadinessChecks({
    url: CONTENT_URL,
    analysis: analyzeHtml(html, CONTENT_URL, 200, 0),
    signals: extractPageSignals(html),
    jsonLd: [],
    robotsTxt: null,
    xRobotsTag: null,
    languageCode,
  });
  const checks = outcome.checks.filter((row) =>
    (CONTENT_READINESS_CHECKS as readonly ReadinessCheck[]).includes(row.check),
  );
  return {
    checks,
    passed: checks.filter((row) => row.outcome === "pass").length,
    applicable: checks.filter((row) => row.outcome !== "na").length,
  };
}

export function fixTexts(
  checks: ReadinessCheckRow[],
): { check: ReadinessCheck; reason: string; fix: string }[] {
  return checks
    .filter((row) => row.outcome === "fail" && row.detail)
    .flatMap((row) =>
      (row.detail ?? "").split(",").flatMap((reason) => {
        const fix = READINESS_FIX_TEXT[`${row.check}:${reason}`];
        return fix ? [{ check: row.check, reason, fix }] : [];
      }),
    );
}
