import { healthBand } from "@/shared/monitoring/health";
import {
  AREAS,
  type Area,
  type MonitorFrequency,
  type MonitorType,
} from "@/types/schemas/monitoring";
import { AgencyDashboardRepository } from "../repositories/AgencyDashboardRepository";
import { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";
import { IncidentRepository } from "../repositories/IncidentRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { currentHealth, MONITOR_AREA } from "./healthScore";

// The project monitoring dashboard (FR-070): health, each area's key numbers
// with their comparison and freshness, the open incidents, recent changes and
// what to do next.

/** Project-level metrics shown per area, and the monitor that measures them. */
const KEY_METRICS: Record<Area, { metric: string; monitor: MonitorType }[]> = {
  technical: [
    { metric: "indexable_pages", monitor: "indexation" },
    { metric: "server_error_share", monitor: "indexation" },
    { metric: "sitemap_urls", monitor: "indexation" },
    { metric: "ssl_days_left", monitor: "ssl" },
  ],
  rankings: [
    { metric: "top3_keywords", monitor: "rankings" },
    { metric: "top10_keywords", monitor: "rankings" },
    { metric: "top20_keywords", monitor: "rankings" },
  ],
  traffic: [
    { metric: "organic_clicks", monitor: "search_console" },
    { metric: "impressions", monitor: "search_console" },
    { metric: "ctr", monitor: "search_console" },
    { metric: "average_position", monitor: "search_console" },
    { metric: "organic_sessions", monitor: "analytics" },
    { metric: "organic_key_events", monitor: "analytics" },
  ],
  backlinks: [
    { metric: "referring_domains", monitor: "backlinks" },
    { metric: "new_spam_links", monitor: "backlinks" },
  ],
  performance: [{ metric: "performance_score", monitor: "performance" }],
  ai_visibility: [{ metric: "brand_visibility", monitor: "ai_visibility" }],
};

const DAY_MS = 86_400_000;
const INTERVAL_DAYS = { daily: 1, weekly: 7 } as const;

/** No successful run within twice the monitor's interval. */
function isStale(
  s: { frequency: MonitorFrequency; lastSuccessAt: string | null },
  now: number,
) {
  if (!s.lastSuccessAt) return true;
  return (
    now - Date.parse(s.lastSuccessAt) > 2 * INTERVAL_DAYS[s.frequency] * DAY_MS
  );
}

type AreaState = "active" | "disabled" | "not_connected";

async function getProjectDashboard(projectId: string) {
  const [
    profile,
    schedules,
    rules,
    open,
    active,
    events,
    actions,
    changes,
    health,
  ] = await Promise.all([
    MonitoringRepository.getProfile(projectId),
    MonitoringRepository.getSchedules(projectId),
    MonitoringRepository.getRules(projectId),
    IncidentRepository.openCounts(projectId),
    IncidentRepository.activeIncidents(projectId, 20),
    IncidentRepository.recentEvents(projectId, 10),
    IncidentRepository.openLinkedActions(projectId),
    BacklinkStateRepository.listChanges(projectId, { limit: 10 }),
    currentHealth(projectId),
  ]);
  const history = await MonitoringRepository.healthHistory(
    projectId,
    new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10),
  );
  const snapshots = await MonitoringRepository.latestProjectSnapshots(
    projectId,
    Object.values(KEY_METRICS).flatMap((list) => list.map((m) => m.metric)),
  );
  const now = Date.now();
  const scheduleOf = new Map(schedules.map((s) => [s.monitor, s]));

  const stale = (monitor: MonitorType) => {
    const s = scheduleOf.get(monitor);
    return s?.enabled ? isStale(s, now) : false;
  };

  const areas = AREAS.map((area) => {
    const monitors = schedules.filter((s) => MONITOR_AREA[s.monitor] === area);
    const enabled = monitors.filter((s) => s.enabled);
    const state: AreaState =
      enabled.length === 0
        ? "disabled"
        : enabled.every((s) => s.lastSkipReason === "source_disconnected")
          ? "not_connected"
          : "active";
    const metrics = KEY_METRICS[area].flatMap(({ metric, monitor }) => {
      const snap = snapshots.get(metric);
      if (!snap || snap.value === null) return [];
      const previous = snap.previousValue;
      const sample = snap.sampleSize ?? previous;
      const minimum = rules.find(
        (r) => r.enabled && r.metric === metric && r.minimumSample !== null,
      )?.minimumSample;
      return [
        {
          metric,
          value: snap.value,
          previous,
          deltaPct:
            previous !== null && previous !== 0
              ? ((snap.value - previous) / Math.abs(previous)) * 100
              : null,
          freshness: snap.collectedAt,
          stale: stale(monitor),
          lowVolume:
            minimum !== undefined && minimum !== null && sample !== null
              ? sample < minimum
              : false,
        },
      ];
    });
    return {
      area,
      state,
      stale: enabled.some((s) => stale(s.monitor)),
      openIncidents: open.filter((i) => i.area === area).length,
      metrics,
    };
  });

  const capIncident = health.capIncidentId
    ? (active.find((i) => i.id === health.capIncidentId) ?? null)
    : null;

  return {
    enabled: profile?.enabled ?? false,
    health: {
      ...health,
      band: health.score === null ? null : healthBand(health.score),
      history: history.map((h) => ({ day: h.day, score: h.score })),
      capIncident: capIncident && {
        id: capIncident.id,
        title: capIncident.title,
      },
    },
    areas,
    incidents: active,
    recent: { backlinkChanges: changes.items, incidentEvents: events },
    nextSteps: {
      fixes: active.slice(0, 5).map((i) => ({
        incidentId: i.id,
        title: i.title,
        severity: i.severity,
        suggestedFix: i.suggestedFix,
      })),
      actions,
    },
  };
}

type AgencySort = "critical" | "health" | "drop";

/** Runs a schedule still has before the end of the UTC month. */
function runsLeftThisMonth(frequency: MonitorFrequency, now: Date) {
  const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const daysLeft = Math.max(0, Math.floor((monthEnd - now.getTime()) / DAY_MS));
  return Math.floor(daysLeft / INTERVAL_DAYS[frequency]);
}

const countOf = (
  rows: { projectId: string; count: number }[],
  projectId: string,
) => Number(rows.find((r) => r.projectId === projectId)?.count ?? 0);

/** One row per monitored project in the organization (FR-071). */
async function getAgencyDashboard(organizationId: string, sort: AgencySort) {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  ).toISOString();
  const [
    projectRows,
    counts,
    scores,
    schedules,
    lost,
    drops,
    credits,
    resolved,
  ] = await Promise.all([
    AgencyDashboardRepository.monitoredProjects(organizationId),
    AgencyDashboardRepository.openIncidentCounts(organizationId),
    AgencyDashboardRepository.healthScoresSince(
      organizationId,
      weekAgo.slice(0, 10),
    ),
    AgencyDashboardRepository.enabledSchedules(organizationId),
    AgencyDashboardRepository.domainChangesSince(
      organizationId,
      "lost_domain",
      weekAgo,
    ),
    AgencyDashboardRepository.rankDropsSince(organizationId, weekAgo),
    AgencyDashboardRepository.creditsUsedSince(organizationId, monthStart),
    AgencyDashboardRepository.recentlyResolved(organizationId, 10),
  ]);

  const rows = projectRows.map((p) => {
    const own = schedules.filter((s) => s.projectId === p.id);
    const history = scores.filter((s) => s.projectId === p.id);
    const score = history.at(-1)?.score ?? null;
    const peak = Math.max(...history.map((h) => h.score));
    const used = Number(credits.find((c) => c.projectId === p.id)?.total ?? 0);
    const projected =
      used +
      own.reduce(
        (sum, s) =>
          sum +
          (s.lastEstimatedCredits ?? 0) * runsLeftThisMonth(s.frequency, now),
        0,
      );
    const open = counts.filter((c) => c.projectId === p.id);
    return {
      projectId: p.id,
      name: p.name,
      score,
      criticalOpen: Number(
        open.find((c) => c.severity === "critical")?.count ?? 0,
      ),
      warningOpen: Number(
        open.find((c) => c.severity === "warning")?.count ?? 0,
      ),
      largestDrop: score === null ? 0 : Math.max(0, peak - score),
      staleMonitors: own
        .filter((s) => isStale(s, now.getTime()))
        .map((s) => s.monitor),
      lostDomains7d: countOf(lost, p.id),
      rankDrops7d: countOf(drops, p.id),
      creditsUsedMonth: used,
      creditsProjectedMonth: projected,
    };
  });
  const compare = {
    critical: (a: (typeof rows)[number], b: (typeof rows)[number]) =>
      b.criticalOpen - a.criticalOpen || b.warningOpen - a.warningOpen,
    health: (a: (typeof rows)[number], b: (typeof rows)[number]) =>
      (a.score ?? 101) - (b.score ?? 101),
    drop: (a: (typeof rows)[number], b: (typeof rows)[number]) =>
      b.largestDrop - a.largestDrop,
  }[sort];
  // oxlint-disable-next-line unicorn/no-array-sort -- lib is ES2022, no toSorted
  return { rows: rows.sort(compare), recentlyResolved: resolved };
}

export const DashboardService = { getProjectDashboard, getAgencyDashboard };
