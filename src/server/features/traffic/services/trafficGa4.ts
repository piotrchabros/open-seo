import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import {
  Ga4ReportingService,
  type Ga4ReportResult,
} from "@/server/features/ga4/services/Ga4ReportingService";

type DateRange = { startDate: string; endDate: string };
type Delta = { current: number; previous: number | null };
type TotalMetric =
  | "sessions"
  | "engagedSessions"
  | "keyEvents"
  | "engagementRate"
  | "averageSessionDuration";

/** @public Used by TrafficService. */
export type AiReferralOverview = {
  dateRange: DateRange;
  previousDateRange: DateRange | null;
  totals: Record<TotalMetric, Delta>;
  sources: {
    sourceMedium: string;
    sessions: number;
    engagedSessions: number;
    keyEvents: number;
  }[];
  landingPages: {
    hostName: string;
    landingPage: string;
    sessions: number;
    engagementRate: number;
    keyEvents: number;
  }[];
  keyEvents: { eventName: string; current: number; previous: number | null }[];
};

type ComparisonRow = NonNullable<Ga4ReportResult["comparison"]>["rows"][number];

function num(value: string | number | null | undefined): number {
  return typeof value === "number" ? value : 0;
}

function str(value: string | number | null | undefined): string {
  return typeof value === "string" ? value : "";
}

function sumMetric(rows: ComparisonRow[], metric: string, side: keyof Delta) {
  return rows.reduce((sum, row) => sum + (row.metrics[metric]?.[side] ?? 0), 0);
}

function buildTotals(
  rows: ComparisonRow[],
  hasPrevious: boolean,
): Record<TotalMetric, Delta> {
  const side = (which: keyof Delta) => {
    const sessions = sumMetric(rows, "sessions", which);
    const engaged = sumMetric(rows, "engagedSessions", which);
    const duration = rows.reduce(
      (sum, row) =>
        sum +
        (row.metrics.averageSessionDuration?.[which] ?? 0) *
          (row.metrics.sessions?.[which] ?? 0),
      0,
    );
    return {
      sessions,
      engagedSessions: engaged,
      keyEvents: sumMetric(rows, "keyEvents", which),
      engagementRate: sessions > 0 ? engaged / sessions : 0,
      averageSessionDuration: sessions > 0 ? duration / sessions : 0,
    };
  };
  const current = side("current");
  const previous = hasPrevious ? side("previous") : null;
  const delta = (metric: TotalMetric): Delta => ({
    current: current[metric],
    previous: previous?.[metric] ?? null,
  });
  return {
    sessions: delta("sessions"),
    engagedSessions: delta("engagedSessions"),
    keyEvents: delta("keyEvents"),
    engagementRate: delta("engagementRate"),
    averageSessionDuration: delta("averageSessionDuration"),
  };
}

/** @public Used by TrafficService. */
export async function getAiReferralOverview(
  projectId: string,
  from: string,
  to: string,
): Promise<AiReferralOverview | null> {
  const connection = await Ga4ConnectionRepository.getByProjectId(projectId);
  if (!connection) return null;

  const base = {
    projectId,
    channel: "ai_assistants",
    startDate: from,
    endDate: to,
  } as const;
  const [channels, sources, landing, events] = await Promise.all([
    Ga4ReportingService.runReport({
      ...base,
      kind: "traffic_acquisition",
      acquisitionBreakdown: "channel_group",
      comparePreviousPeriod: true,
    }),
    Ga4ReportingService.runReport({
      ...base,
      kind: "traffic_acquisition",
      acquisitionBreakdown: "source_medium",
      limit: 20,
    }),
    Ga4ReportingService.runReport({
      ...base,
      kind: "landing_pages",
      limit: 20,
    }),
    Ga4ReportingService.runReport({
      ...base,
      kind: "key_events",
      comparePreviousPeriod: true,
    }),
  ]);

  const comparison = channels.comparison;
  return {
    dateRange: channels.request.resolvedDateRange,
    previousDateRange: comparison?.previousDateRange ?? null,
    totals: buildTotals(comparison?.rows ?? [], comparison !== undefined),
    sources: sources.rows.map((row) => ({
      sourceMedium: str(row.sessionSourceMedium),
      sessions: num(row.sessions),
      engagedSessions: num(row.engagedSessions),
      keyEvents: num(row.keyEvents),
    })),
    landingPages: landing.rows.map((row) => ({
      hostName: str(row.hostName),
      landingPage: str(row.landingPage),
      sessions: num(row.sessions),
      engagementRate: num(row.engagementRate),
      keyEvents: num(row.keyEvents),
    })),
    keyEvents: (events.comparison?.rows ?? []).map((row) => ({
      eventName: str(row.dimensions.eventName),
      current: row.metrics.keyEvents?.current ?? 0,
      previous: row.metrics.keyEvents?.previous ?? null,
    })),
  };
}
