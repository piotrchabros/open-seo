import { sort } from "remeda";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import type { DataQuality } from "@/types/schemas/monitoring";
import type { Collector, SnapshotDraft } from "./types";

// Daily Search Console comparison on final data only (FR-020): the 7 most
// recent final days against the 7 before them. Days Search Console has not
// finalized yet never enter a window, so a drop they show cannot fire.

const WINDOW_DAYS = 7;
/** Enough history for both windows even when the newest final day lags. */
const LOOKBACK_DAYS = 45;
const DAY_MS = 86_400_000;

type Day = {
  date: string;
  clicks: number;
  impressions: number;
  position: number;
};

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function totals(days: Day[]) {
  const clicks = days.reduce((sum, d) => sum + d.clicks, 0);
  const impressions = days.reduce((sum, d) => sum + d.impressions, 0);
  // Impression-weighted, as Search Console reports a period's position.
  const position =
    impressions > 0
      ? days.reduce((sum, d) => sum + d.position * d.impressions, 0) /
        impressions
      : null;
  return {
    clicks,
    impressions,
    ctr:
      impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : null,
    position: position === null ? null : Math.round(position * 10) / 10,
  };
}

export const collectSearchConsole: Collector = async (ctx) => {
  const now = Date.parse(ctx.startedAt);
  let rows;
  try {
    ({ rows } = await GscService.getPerformance({
      projectId: ctx.projectId,
      dimensions: ["date"],
      startDate: isoDay(now - LOOKBACK_DAYS * DAY_MS),
      endDate: isoDay(now - DAY_MS),
      dataState: "final",
      rowLimit: LOOKBACK_DAYS + 1,
    }));
  } catch (error) {
    if (
      error instanceof GscNotConnectedError ||
      isExpectedGrantFailure(error)
    ) {
      return {
        snapshots: [],
        quality: "failed",
        costs: [],
        skipReason: "source_disconnected",
        errorMessage: "Search Console is disconnected.",
      };
    }
    throw error;
  }

  const days: Day[] = sort(
    rows.flatMap((r) =>
      r.keys?.[0]
        ? [
            {
              date: r.keys[0],
              clicks: r.clicks,
              impressions: r.impressions,
              position: r.position,
            },
          ]
        : [],
    ),
    (a, b) => b.date.localeCompare(a.date),
  );
  if (days.length === 0) {
    return {
      snapshots: [],
      quality: "failed",
      costs: [],
      errorMessage: "Search Console returned no final days.",
    };
  }

  // Calendar windows ending on the newest final day; a missing day inside a
  // window means Search Console has no data for it.
  const latest = Date.parse(`${days[0].date}T00:00:00Z`);
  const inWindow = (offset: number) => {
    const end = isoDay(latest - offset * WINDOW_DAYS * DAY_MS);
    const start = isoDay(
      latest - (offset * WINDOW_DAYS + WINDOW_DAYS - 1) * DAY_MS,
    );
    return {
      start,
      end,
      days: days.filter((d) => d.date >= start && d.date <= end),
    };
  };
  const current = inWindow(0);
  const previous = inWindow(1);
  const quality: DataQuality =
    current.days.length < WINDOW_DAYS || previous.days.length < WINDOW_DAYS
      ? "partial"
      : "complete";
  const latestWeek = totals(current.days);
  const priorWeek = totals(previous.days);

  const base = {
    scopeType: "project" as const,
    scopeKey: "project",
    assetId: null,
    textValue: null,
    periodStart: current.start,
    periodEnd: current.end,
    sampleSize: priorWeek.clicks,
    dataQuality: quality,
    source: "gsc" as const,
  };
  const snapshots: SnapshotDraft[] = [
    {
      ...base,
      metric: "organic_clicks",
      value: latestWeek.clicks,
      previousValue: priorWeek.clicks,
    },
    {
      ...base,
      metric: "impressions",
      value: latestWeek.impressions,
      previousValue: priorWeek.impressions,
    },
    {
      ...base,
      metric: "ctr",
      value: latestWeek.ctr,
      previousValue: priorWeek.ctr,
    },
    {
      ...base,
      metric: "average_position",
      value: latestWeek.position,
      previousValue: priorWeek.position,
    },
  ];
  return { snapshots, quality, costs: [] };
};
