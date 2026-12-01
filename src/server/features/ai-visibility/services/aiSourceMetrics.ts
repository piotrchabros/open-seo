import type { BillingCustomerContext } from "@/server/billing/subscription";
import { createDataforseoClient } from "@/server/lib/dataforseo/client";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { AppError } from "@/server/lib/errors";
import { hasDataforseoAccess } from "@/server/lib/provider-access";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import type { AiSourceMetricsEstimate } from "@/shared/ai-visibility";
import {
  AUTUMN_SEO_DATA_CREDITS_PER_USD,
  creditsForProviderUsd,
} from "@/shared/billing";
import type {
  AiPageSourcesInput,
  LoadAiSourceMetricsInput,
} from "@/types/schemas/ai-visibility";
import {
  listSourceDomainMetrics,
  upsertSourceDomainMetrics,
} from "../repositories/aiSourceMetricsRepository";
import { AiVisibilityError } from "./aiVisibilityErrors";
import { requireConfiguration } from "./aiVisibilityMutation";
import { loadAiSources } from "./aiVisibilityResults";

const SOURCE_METRICS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const providerTarget = (domain: string) => domain.replace(/^www\./, "");

/** The domains in the filtered view whose metrics are missing or stale. */
async function sourceMetricsScope(input: AiPageSourcesInput) {
  const { tracker } = await requireConfiguration(input.projectId);
  const sources = await loadAiSources({
    ...input,
    cursor: undefined,
    limit: 1000,
  });
  const domains = [...new Set(sources.rows.map((row) => row.domain))];
  const cached = new Map(
    (await listSourceDomainMetrics(input.projectId)).map((m) => [
      m.domain,
      m.fetchedAt,
    ]),
  );
  const staleBefore = Date.now() - SOURCE_METRICS_TTL_MS;
  const uncached = domains.filter((domain) => {
    const fetchedAt = cached.get(domain);
    return !fetchedAt || new Date(fetchedAt).getTime() < staleBefore;
  });
  return {
    domains,
    uncached,
    targets: [...new Set(uncached.map(providerTarget))],
    locationCode: tracker.locationCode,
    languageCode: tracker.languageCode,
  };
}

/** Customer cost of both metered calls: credits when hosted, else provider USD. */
async function sourceMetricsCost(
  scope: Awaited<ReturnType<typeof sourceMetricsScope>>,
) {
  if (!scope.targets.length) return { costUsd: 0, costCredits: 0 };
  const calls = [
    dataforseoPricing.backlinks.bulkRanks(scope),
    dataforseoPricing.domain.bulkTrafficEstimation(scope),
  ];
  if (!(await isHostedServerAuthMode()))
    return {
      costUsd: Math.round(calls.reduce((a, b) => a + b, 0) * 1e6) / 1e6,
      costCredits: 0,
    };
  // The meter reserves and charges each call's credits separately.
  const costCredits = calls.reduce(
    (sum, usd) => sum + creditsForProviderUsd(usd),
    0,
  );
  return {
    costUsd:
      Math.round((costCredits / AUTUMN_SEO_DATA_CREDITS_PER_USD) * 1e6) / 1e6,
    costCredits,
  };
}

export async function estimateAiSourceMetrics(
  input: AiPageSourcesInput,
): Promise<AiSourceMetricsEstimate> {
  const scope = await sourceMetricsScope(input);
  return {
    available: await hasDataforseoAccess(),
    domainCount: scope.domains.length,
    uncachedDomainCount: scope.uncached.length,
    ...(await sourceMetricsCost(scope)),
  };
}

export async function loadAiSourceMetrics(
  input: LoadAiSourceMetricsInput,
  customer: BillingCustomerContext,
): Promise<{ loadedDomainCount: number }> {
  if (!(await hasDataforseoAccess()))
    throw new AiVisibilityError(
      "PROVIDER_NOT_CONFIGURED",
      "Configure DataForSEO before loading Visits & DR.",
    );
  const scope = await sourceMetricsScope(input);
  const { costUsd } = await sourceMetricsCost(scope);
  if (costUsd > input.maxCostUsd)
    throw new AppError(
      "VALIDATION_ERROR",
      "The estimate changed. Review the new cost before loading Visits & DR.",
    );
  if (!scope.uncached.length) return { loadedDomainCount: 0 };

  const client = createDataforseoClient(customer);
  const [ranks, traffic] = await Promise.all([
    client.backlinks.bulkRanks({
      targets: scope.targets,
      creditFeature: "ai_citations",
    }),
    client.domain.bulkTrafficEstimation({
      targets: scope.targets,
      locationCode: scope.locationCode,
      languageCode: scope.languageCode,
      creditFeature: "ai_citations",
    }),
  ]);
  const rankByTarget = new Map(ranks.map((r) => [r.target, r.rank]));
  const etvByTarget = new Map(
    traffic.map((t) => [t.target, t.metrics?.organic?.etv]),
  );
  // Domains the provider skipped are stored as null, so they are not billed
  // again until the cache expires.
  await upsertSourceDomainMetrics(
    input.projectId,
    scope.uncached.map((domain) => {
      const etv = etvByTarget.get(providerTarget(domain));
      return {
        domain,
        monthlyVisits: etv == null ? null : Math.round(etv),
        domainRating: rankByTarget.get(providerTarget(domain)) ?? null,
      };
    }),
    new Date().toISOString(),
  );
  return { loadedDomainCount: scope.uncached.length };
}
