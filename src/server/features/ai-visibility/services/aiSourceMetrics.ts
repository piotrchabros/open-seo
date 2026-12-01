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

// Sorting never changes which domains are in scope, so callers may omit it.
type SourcesScope = Omit<AiPageSourcesInput, "sort" | "order"> &
  Partial<Pick<AiPageSourcesInput, "sort" | "order">>;

const providerTarget = (domain: string) => domain.replace(/^www\./, "");

/**
 * The domains in the filtered view whose metrics are missing, stale, or
 * half-loaded, split by the provider call each one still needs.
 */
async function sourceMetricsScope(input: SourcesScope) {
  const { tracker } = await requireConfiguration(input.projectId);
  const sources = await loadAiSources({
    ...input,
    cursor: undefined,
    limit: 1000,
  });
  const domains = [...new Set(sources.rows.map((row) => row.domain))];
  const cached = new Map(
    (await listSourceDomainMetrics(input.projectId)).map((m) => [m.domain, m]),
  );
  const rankDomains = domains.filter(
    (d) =>
      isStale(cached.get(d)) ||
      cached.get(d)?.pendingMetric === "domain_rating",
  );
  const trafficDomains = domains.filter(
    (d) =>
      isStale(cached.get(d)) ||
      cached.get(d)?.pendingMetric === "monthly_visits",
  );
  const uncached = domains.filter(
    (d) => rankDomains.includes(d) || trafficDomains.includes(d),
  );
  return {
    domains,
    uncached,
    cached,
    rankDomains,
    trafficDomains,
    rankTargets: [...new Set(rankDomains.map(providerTarget))],
    trafficTargets: [...new Set(trafficDomains.map(providerTarget))],
    locationCode: tracker.locationCode,
    languageCode: tracker.languageCode,
  };
}

function isStale(row?: { fetchedAt: string }) {
  return (
    !row ||
    new Date(row.fetchedAt).getTime() < Date.now() - SOURCE_METRICS_TTL_MS
  );
}

/** Customer cost of the metered calls: credits when hosted, else provider USD. */
async function sourceMetricsCost(
  scope: Awaited<ReturnType<typeof sourceMetricsScope>>,
) {
  const calls = [
    ...(scope.rankTargets.length
      ? [dataforseoPricing.backlinks.bulkRanks({ targets: scope.rankTargets })]
      : []),
    ...(scope.trafficTargets.length
      ? [
          dataforseoPricing.domain.bulkTrafficEstimation({
            targets: scope.trafficTargets,
            locationCode: scope.locationCode,
            languageCode: scope.languageCode,
          }),
        ]
      : []),
  ];
  if (!calls.length) return { costUsd: 0, costCredits: 0 };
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
  input: SourcesScope,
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
  input: SourcesScope & Pick<LoadAiSourceMetricsInput, "maxCostUsd">,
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
  const [ranks, traffic] = await Promise.allSettled([
    scope.rankTargets.length
      ? client.backlinks.bulkRanks({
          targets: scope.rankTargets,
          creditFeature: "ai_citations",
        })
      : Promise.resolve([]),
    scope.trafficTargets.length
      ? client.domain.bulkTrafficEstimation({
          targets: scope.trafficTargets,
          locationCode: scope.locationCode,
          languageCode: scope.languageCode,
          creditFeature: "ai_citations",
        })
      : Promise.resolve([]),
  ]);
  const rankByTarget = new Map(
    ranks.status === "fulfilled"
      ? ranks.value.map((r) => [r.target, r.rank])
      : [],
  );
  const etvByTarget = new Map(
    traffic.status === "fulfilled"
      ? traffic.value.map((t) => [t.target, t.metrics?.organic?.etv])
      : [],
  );
  const rankDomains = new Set(scope.rankDomains);
  const trafficDomains = new Set(scope.trafficDomains);
  const rankOk = ranks.status === "fulfilled";
  const trafficOk = traffic.status === "fulfilled";
  const now = new Date().toISOString();
  // Domains the provider skipped are stored as null, so they are not billed
  // again until the cache expires.
  const rows = scope.uncached.flatMap((domain) => {
    const needRank = rankDomains.has(domain);
    const needTraffic = trafficDomains.has(domain);
    if (!(needRank && rankOk) && !(needTraffic && trafficOk)) return [];
    const existing = scope.cached.get(domain);
    const etv = etvByTarget.get(providerTarget(domain));
    return [
      {
        domain,
        domainRating:
          needRank && rankOk
            ? (rankByTarget.get(providerTarget(domain)) ?? null)
            : (existing?.domainRating ?? null),
        monthlyVisits:
          needTraffic && trafficOk
            ? etv == null
              ? null
              : Math.round(etv)
            : (existing?.monthlyVisits ?? null),
        pendingMetric:
          needRank && !rankOk
            ? ("domain_rating" as const)
            : needTraffic && !trafficOk
              ? ("monthly_visits" as const)
              : null,
        fetchedAt: existing && !isStale(existing) ? existing.fetchedAt : now,
      },
    ];
  });
  await upsertSourceDomainMetrics(input.projectId, rows);
  // The succeeded half is cached, so a retry bills only the missing one.
  const failed = [ranks, traffic].find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return { loadedDomainCount: scope.uncached.length };
}
