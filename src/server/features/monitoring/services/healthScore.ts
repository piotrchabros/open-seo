import { computeHealth, type AreaCounts } from "@/shared/monitoring/health";
import type { Area, MonitorType } from "@/types/schemas/monitoring";
import { IncidentRepository } from "../repositories/IncidentRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";

// SEO Health Score (FR-080): recomputed after each evaluation and each
// incident change, stored once per day in the profile's time zone.

export const MONITOR_AREA: Record<MonitorType, Area> = {
  indexation: "technical",
  ssl: "technical",
  rankings: "rankings",
  rankings_priority: "rankings",
  search_console: "traffic",
  analytics: "traffic",
  backlinks: "backlinks",
  performance: "performance",
  ai_visibility: "ai_visibility",
};

/** YYYY-MM-DD of `at` in a time zone. */
function dayIn(timezone: string, at = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/**
 * Areas with an enabled, connected monitor that has measured at least once.
 * An area waiting for its first measurement has nothing to score yet.
 */
function coveredAreas(
  schedules: {
    monitor: MonitorType;
    enabled: boolean;
    lastSkipReason: string | null;
    lastSuccessAt: string | null;
  }[],
) {
  return [
    ...new Set(
      schedules
        .filter(
          (s) =>
            s.enabled &&
            s.lastSuccessAt !== null &&
            s.lastSkipReason !== "source_disconnected",
        )
        .map((s) => MONITOR_AREA[s.monitor]),
    ),
  ];
}

/** The score from the project's open incidents and covered areas right now. */
export async function currentHealth(projectId: string) {
  const [schedules, open, assets] = await Promise.all([
    MonitoringRepository.getSchedules(projectId),
    IncidentRepository.openCounts(projectId),
    MonitoringRepository.getAssets(projectId),
  ]);
  const keyPages = new Set(
    assets.filter((a) => a.isHome || a.isMoneyPage).map((a) => a.id),
  );
  const byArea: Partial<Record<Area, AreaCounts>> = {};
  for (const incident of open) {
    const counts = (byArea[incident.area] ??= { critical: 0, warning: 0 });
    counts[incident.severity]++;
  }
  const cap = open.find(
    (i) => i.severity === "critical" && i.assetId && keyPages.has(i.assetId),
  );
  return computeHealth(byArea, coveredAreas(schedules), cap?.id ?? null);
}

export async function refreshHealthScore(projectId: string) {
  const profile = await MonitoringRepository.getProfile(projectId);
  if (!profile?.enabled) return;
  const health = await currentHealth(projectId);
  if (health.score === null) return;
  await MonitoringRepository.upsertHealthScore({
    projectId,
    day: dayIn(profile.timezone),
    score: health.score,
    technical: health.areas.technical ?? null,
    rankings: health.areas.rankings ?? null,
    traffic: health.areas.traffic ?? null,
    backlinks: health.areas.backlinks ?? null,
    performance: health.areas.performance ?? null,
    aiVisibility: health.areas.ai_visibility ?? null,
    capIncidentId: health.capIncidentId,
  });
}
