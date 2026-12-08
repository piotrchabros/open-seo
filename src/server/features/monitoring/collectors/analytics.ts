import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import {
  ga4DateInTimeZone,
  shiftGa4Date,
} from "@/server/features/ga4/services/Ga4Dates";
import { Ga4OrganicOverviewService } from "@/server/features/ga4/services/Ga4OrganicOverviewService";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import type { Collector, CollectorResult, SnapshotDraft } from "./types";

// Daily Google Analytics comparison of organic traffic: the 7 days ending the
// day before yesterday in the property's time zone against the 7 before them.
// Yesterday is left out because GA4 is still processing it.

const WINDOW_DAYS = 7;

/** Errors that mean the source cannot be read until someone reconnects it. */
const DISCONNECTED = new Set([
  "ga4_not_connected",
  "ga4_reconnect_required",
  "ga4_property_inaccessible",
]);

const disconnected: CollectorResult = {
  snapshots: [],
  quality: "failed",
  costs: [],
  skipReason: "source_disconnected",
  errorMessage: "Google Analytics is disconnected.",
};

const METRICS = [
  ["organic_sessions", "sessions"],
  ["organic_key_events", "keyEvents"],
  ["organic_transactions", "transactions"],
  ["organic_revenue", "purchaseRevenue"],
] as const;

const num = (
  row: Record<string, string | number | null> | null,
  key: string,
) => (typeof row?.[key] === "number" ? row[key] : row ? 0 : null);

export const collectAnalytics: Collector = async (ctx) => {
  const connection = await Ga4ConnectionRepository.getByProjectId(
    ctx.projectId,
  );
  if (!connection) return disconnected;
  const endDate = shiftGa4Date(
    ga4DateInTimeZone(new Date(ctx.startedAt), connection.propertyTimeZone),
    -2,
  );
  const startDate = shiftGa4Date(endDate, -(WINDOW_DAYS - 1));
  let overview;
  try {
    overview = await Ga4OrganicOverviewService.getOrganicOverview(
      { projectId: ctx.projectId, startDate, endDate },
      { now: new Date(ctx.startedAt) },
    );
  } catch (error) {
    if (error instanceof Ga4ReportError && DISCONNECTED.has(error.code)) {
      return disconnected;
    }
    throw error;
  }
  const { current, previous, request, reportMetadata } = overview;
  // Sampled or thresholded data is kept but never resolves an incident.
  const quality = reportMetadata.hasLimitedData ? "partial" : "complete";
  const snapshots: SnapshotDraft[] = METRICS.map(([metric, key]) => ({
    metric,
    scopeType: "project",
    scopeKey: "project",
    assetId: null,
    textValue: null,
    periodStart: request.resolvedDateRange.startDate,
    periodEnd: request.resolvedDateRange.endDate,
    value: num(current, key),
    previousValue: num(previous, key),
    sampleSize: num(previous, key),
    source: "ga4",
    dataQuality: quality,
  }));
  return { snapshots, quality, costs: [] };
};
