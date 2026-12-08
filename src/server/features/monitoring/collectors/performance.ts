import { sort } from "remeda";
import { DataforseoChargedTaskError } from "@/server/lib/dataforseo/envelope";
import { fetchLighthouseResult } from "@/server/lib/dataforseo/lighthouse";
import type { DataQuality } from "@/types/schemas/monitoring";
import { MAX_PERFORMANCE_PAGES } from "../services/MonitoringCostService";
import type { Collector, ProviderCost, SnapshotDraft } from "./types";

// Weekly Core Web Vitals on up to 10 priority pages, mobile Lighthouse lab
// data. Pages run one at a time: a Lighthouse payload is several megabytes.
// Per-page values feed the perf_threshold rules; the project-level
// performance score is the pages' average, for the dashboard only.

const PAGE_METRICS = [
  ["lcp_ms", "largestContentfulPaint"],
  ["inp_ms", "interactionToNextPaint"],
  ["cls", "cumulativeLayoutShift"],
  ["ttfb_ms", "serverResponseTime"],
] as const;

export const collectPerformance: Collector = async (ctx) => {
  const pages = sort(
    ctx.assets.flatMap((a) =>
      a.type === "page" && a.url ? [{ ...a, url: a.url }] : [],
    ),
    (a, b) => a.priority - b.priority,
  ).slice(0, MAX_PERFORMANCE_PAGES);
  if (pages.length === 0) {
    return {
      snapshots: [],
      quality: "failed",
      costs: [],
      skipReason: "no_assets",
      errorMessage: "No priority pages to check.",
    };
  }

  const costs: ProviderCost[] = [];
  const snapshots: SnapshotDraft[] = [];
  const scores: number[] = [];
  let failed = 0;
  for (const page of pages) {
    const base = {
      scopeType: "page" as const,
      scopeKey: page.id,
      assetId: page.id,
      textValue: null,
      periodStart: null,
      periodEnd: null,
      previousValue: null,
      sampleSize: null,
      source: "dataforseo_lighthouse" as const,
    };
    try {
      const { data, billing } = await fetchLighthouseResult({
        url: page.url,
        strategy: "mobile",
      });
      costs.push(billing);
      for (const [metric, key] of PAGE_METRICS) {
        const value = data.metrics[key].numericValue;
        snapshots.push({
          ...base,
          metric,
          value,
          dataQuality: value === null ? "failed" : "complete",
        });
      }
      if (data.scores.performance !== null) {
        scores.push(data.scores.performance);
        snapshots.push({
          ...base,
          metric: "performance_score",
          value: data.scores.performance,
          dataQuality: "complete",
        });
      }
    } catch (error) {
      // A charged task that returned nothing usable still costs the run.
      if (error instanceof DataforseoChargedTaskError)
        costs.push(error.billing);
      failed++;
      console.warn("monitoring.performance_page_failed", {
        runId: ctx.runId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const quality: DataQuality =
    failed === pages.length ? "failed" : failed > 0 ? "partial" : "complete";
  if (scores.length) {
    snapshots.push({
      metric: "performance_score",
      scopeType: "project",
      scopeKey: "project",
      assetId: null,
      textValue: null,
      periodStart: null,
      periodEnd: null,
      value: Math.round(scores.reduce((s, v) => s + v, 0) / scores.length),
      previousValue: null,
      sampleSize: scores.length,
      source: "dataforseo_lighthouse",
      dataQuality: quality,
    });
  }
  return {
    snapshots,
    quality,
    costs,
    errorMessage: failed ? `${failed} of ${pages.length} pages failed.` : null,
  };
};
