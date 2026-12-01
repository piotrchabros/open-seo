import { z } from "zod";
import { loadAiSourceMetricsSchema } from "@/types/schemas/ai-visibility";
import { defineAiTool } from "./define-ai-tool";

export const loadSourceDomainMetricsTool = defineAiTool({
  name: "load_source_domain_metrics",
  title: "Load source domain metrics",
  input: loadAiSourceMetricsSchema
    .omit({ cursor: true, limit: true, sort: true, order: true })
    .extend({
      maxCostUsd: loadAiSourceMetricsSchema.shape.maxCostUsd
        .optional()
        .describe(
          "Omit to get the estimate only. To load, pass the estimate's costUsd after the user confirms; refused if the current cost is higher.",
        ),
    }),
  output: z.looseObject({
    loaded: z.boolean(),
    loadedDomainCount: z.number(),
    estimate: z.looseObject({
      available: z.boolean(),
      domainCount: z.number(),
      uncachedDomainCount: z.number(),
      costUsd: z.number(),
      costCredits: z.number(),
    }),
  }),
  readOnly: false,
  openWorld: true,
  path: "sources",
  description:
    "Load monthly Visits and Domain Rating for the cited source domains behind get_ai_visibility_sources, so they can be read and sorted there. Paid: DataForSEO data uses credits, and loaded domains are cached for 30 days. Takes the same filters as get_ai_visibility_sources. Without maxCostUsd it only returns the estimate. After the user confirms the price, call again with maxCostUsd set to the estimate's costUsd. A refusal means the cost rose: call again without maxCostUsd for the new estimate.",
  execute: async (s, a, b) => {
    const estimate = await s.estimateSourceMetrics({ ...a, limit: 1000 });
    if (a.maxCostUsd === undefined)
      return { loaded: false, loadedDomainCount: 0, estimate };
    const { loadedDomainCount } = await s.loadSourceMetrics(
      { ...a, limit: 1000, maxCostUsd: a.maxCostUsd },
      b,
    );
    return { loaded: true, loadedDomainCount, estimate };
  },
  summarize: (d) =>
    !d.estimate.available
      ? "DataForSEO is not configured, so Visits & DR cannot be loaded."
      : d.loaded
        ? `Loaded Visits & DR for ${d.loadedDomainCount} domains; read them with get_ai_visibility_sources.`
        : `${d.estimate.uncachedDomainCount} of ${d.estimate.domainCount} domains need Visits & DR: $${d.estimate.costUsd} (${d.estimate.costCredits} credits). Call again with maxCostUsd=${d.estimate.costUsd} after the user confirms.`,
});
