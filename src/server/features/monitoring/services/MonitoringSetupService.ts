/* eslint-disable max-lines -- one service object for monitoring setup: profile, schedules, assets, rules and tracker sync share its validation helpers */
import { sort } from "remeda";
import { listAssignableMembers } from "@/server/features/growth-actions/services/assignees";
import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import { Ga4ReportingService } from "@/server/features/ga4/services/Ga4ReportingService";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import { GscService } from "@/server/features/gsc/services/GscService";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { getLatestSnapshotsForKeywords } from "@/server/features/rank-tracking/repositories/snapshotQueries";
import { RankTrackingKeywordService } from "@/server/features/rank-tracking/services/RankTrackingKeywordService";
import { resolveNextCheckAt } from "@/server/features/rank-tracking/services/configSchedule";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { computeNextCheckAt } from "@/shared/rank-tracking";
import { canonicalUrlKey } from "@/server/lib/audit/url-utils";
import { isMonitoringEmailAvailable } from "@/server/email/loops";
import { AppError } from "@/server/lib/errors";
import { validatePageUrl } from "@/server/lib/readiness/fetchPage";
import {
  buildPresetRules,
  buildSystemRules,
} from "@/shared/monitoring/presets";
import { creditsPerRun } from "@/shared/monitoring/cost";
import { RULE_DEFINITIONS } from "@/shared/monitoring/rules";
import {
  MONITOR_ALLOWED_FREQUENCIES,
  MONITOR_TYPES,
  type MonitorSetting,
  type MonitorType,
  type Preset,
  type SaveAssetsInput,
  type SaveRuleInput,
  type SaveSetupInput,
} from "@/types/schemas/monitoring";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { MonitoringSetupRepository } from "../repositories/MonitoringSetupRepository";
import { IncidentService } from "./IncidentService";
import { MonitoringCostService } from "./MonitoringCostService";

// Monitoring configuration: turning it on, choosing monitors, responsible
// members, priority assets, thresholds and backlink domain marks.

type Scope = { projectId: string; organizationId: string };
type ProjectScope = Scope & {
  userId: string;
  domain: string | null;
};

const MAX_SUGGESTIONS = 10;

async function sources(projectId: string) {
  const [gsc, ga4, keywords, ai] = await Promise.all([
    GscConnectionRepository.getByProjectId(projectId),
    Ga4ConnectionRepository.getByProjectId(projectId),
    MonitoringSetupRepository.trackedKeywords(projectId),
    AiVisibilityRepository.getConfiguration(projectId).catch(() => null),
  ]);
  return {
    gscConnected: !!gsc,
    ga4Connected: !!ga4,
    rankTrackerKeywords: keywords.length,
    aiTracker: !!ai,
  };
}

type Sources = Awaited<ReturnType<typeof sources>>;

function sourceAvailable(type: MonitorType, s: Sources) {
  switch (type) {
    case "search_console":
      return s.gscConnected;
    case "analytics":
      return s.ga4Connected;
    case "rankings":
    case "rankings_priority":
      return s.rankTrackerKeywords > 0;
    case "ai_visibility":
      return s.aiTracker;
    default:
      return true;
  }
}

/** Top landing pages: Search Console clicks, then GA4 organic sessions. */
async function suggestPages(
  projectId: string,
  s: Sources,
  chosen: Set<string>,
): Promise<{ url: string; source: "gsc" | "ga4"; value: number }[]> {
  const pick = (
    rows: { url: string; value: number }[],
    source: "gsc" | "ga4",
  ) =>
    rows
      .filter((r) => !chosen.has(canonicalUrlKey(r.url)))
      .slice(0, MAX_SUGGESTIONS)
      .map((r) => ({ ...r, source }));
  if (s.gscConnected) {
    try {
      const result = await GscService.getPerformance({
        projectId,
        dimensions: ["page"],
        dateRange: "last_28_days",
        dataState: "final",
        rowLimit: 30,
      });
      return pick(
        result.rows.flatMap((r) =>
          r.keys?.[0] ? [{ url: r.keys[0], value: r.clicks }] : [],
        ),
        "gsc",
      );
    } catch {
      // Fall through to Analytics.
    }
  }
  if (s.ga4Connected) {
    try {
      const report = await Ga4ReportingService.runReport({
        projectId,
        kind: "landing_pages",
        limit: 30,
      });
      return pick(
        report.rows.flatMap((r) => {
          const host = r.hostName;
          const page = r.landingPage;
          if (typeof host !== "string" || typeof page !== "string") return [];
          return [
            { url: `https://${host}${page}`, value: Number(r.sessions ?? 0) },
          ];
        }),
        "ga4",
      );
    } catch {
      return [];
    }
  }
  return [];
}

/** Tracked keywords by current position (1–20 first), then search volume. */
async function suggestKeywords(projectId: string, chosen: Set<string>) {
  const configs = (
    await RankTrackingRepository.getConfigsForProject(projectId)
  ).filter((c) => c.isActive);
  const best = new Map<string, number>();
  for (const config of configs) {
    for (const snap of await getLatestSnapshotsForKeywords(config.id)) {
      if (snap.position == null) continue;
      const prev = best.get(snap.trackingKeywordId);
      if (prev === undefined || snap.position < prev)
        best.set(snap.trackingKeywordId, snap.position);
    }
  }
  const keywords = await MonitoringSetupRepository.trackedKeywords(projectId);
  const rank = (id: string) => {
    const p = best.get(id);
    return p !== undefined && p <= 20 ? p : 1000 + (p ?? 1000);
  };
  return sort(
    keywords.filter((k) => !chosen.has(k.id)),
    (a, b) =>
      rank(a.id) - rank(b.id) ||
      (b.searchVolume ?? -1) - (a.searchVolume ?? -1),
  )
    .slice(0, MAX_SUGGESTIONS)
    .map((k) => ({
      id: k.id,
      keyword: k.keyword,
      position: best.get(k.id) ?? null,
      searchVolume: k.searchVolume,
    }));
}

async function getSetup(scope: Scope & { userId: string }) {
  const { projectId } = scope;
  const [profile, schedules, assets, responsible, rules, marks, src, members] =
    await Promise.all([
      MonitoringRepository.getProfile(projectId),
      MonitoringRepository.getSchedules(projectId),
      MonitoringRepository.getAssets(projectId),
      MonitoringRepository.getResponsibleUserIds(projectId),
      MonitoringRepository.getRules(projectId),
      MonitoringSetupRepository.getDomainMarks(projectId),
      sources(projectId),
      listAssignableMembers({ organizationId: scope.organizationId }),
    ]);
  const chosenPages = new Set(
    assets.flatMap((a) => (a.urlKey ? [a.urlKey] : [])),
  );
  const chosenKeywords = new Set(
    assets.flatMap((a) => (a.rankKeywordId ? [a.rankKeywordId] : [])),
  );
  const [topPages, topKeywords, trackedKeywords] = await Promise.all([
    suggestPages(projectId, src, chosenPages),
    suggestKeywords(projectId, chosenKeywords),
    MonitoringSetupRepository.trackedKeywords(projectId),
  ]);
  return {
    profile,
    schedules,
    assets,
    responsibleUserIds: responsible,
    members,
    rules: rules.map((r) => ({
      ...r,
      system: RULE_DEFINITIONS[r.kind].system,
      edited: r.presetValue !== null && r.thresholdValue !== r.presetValue,
    })),
    domainMarks: marks,
    sources: src,
    trackedKeywords: trackedKeywords.map((k) => ({
      id: k.id,
      keyword: k.keyword,
    })),
    suggestions: { topPages, topKeywords },
    currentUserId: scope.userId,
    emailAvailable: isMonitoringEmailAvailable(),
  };
}

function validateMonitors(monitors: MonitorSetting[], src: Sources) {
  for (const m of monitors) {
    if (!MONITOR_ALLOWED_FREQUENCIES[m.type].includes(m.frequency)) {
      throw new AppError(
        "VALIDATION_ERROR",
        `${m.type} cannot run ${m.frequency}.`,
      );
    }
    if (m.enabled && !sourceAvailable(m.type, src)) {
      throw new AppError("MONITOR_SOURCE_UNAVAILABLE", undefined, {
        monitor: m.type,
      });
    }
  }
}

async function validateAssignees(organizationId: string, userIds: string[]) {
  const members = await listAssignableMembers({ organizationId });
  const ids = new Set(members.map((m) => m.userId));
  if (userIds.length === 0 || userIds.some((id) => !ids.has(id))) {
    throw new AppError("INVALID_ASSIGNEE");
  }
}

function ruleRows(projectId: string, preset: Preset, now: string) {
  return [...buildPresetRules(preset), ...buildSystemRules()].map((r) => {
    const def = RULE_DEFINITIONS[r.kind];
    return {
      id: crypto.randomUUID(),
      projectId,
      kind: r.kind,
      area: def.area,
      severity: r.severity,
      metric: r.metric,
      scopeType: def.scopeType,
      comparison: def.comparison,
      operator: def.operator,
      windowDays: r.windowDays,
      thresholdValue: r.thresholdValue,
      minimumSample: r.minimumSample,
      cooldownHours: r.cooldownHours,
      presetValue: def.system ? null : r.thresholdValue,
      enabled: true,
      updatedAt: now,
    };
  });
}

/** Moves unedited rules to a new preset's values; edited rules stay. */
async function applyPreset(projectId: string, preset: Preset, now: string) {
  const target = new Map(
    buildPresetRules(preset).map((r) => [
      `${r.kind}|${r.severity}|${r.metric}`,
      r,
    ]),
  );
  for (const rule of await MonitoringRepository.getRules(projectId)) {
    const next = target.get(`${rule.kind}|${rule.severity}|${rule.metric}`);
    if (!next || rule.presetValue === null) continue;
    const edited = rule.thresholdValue !== rule.presetValue;
    await MonitoringRepository.updateRule(projectId, rule.id, {
      presetValue: next.thresholdValue,
      minimumSample: next.minimumSample,
      ...(!edited && { thresholdValue: next.thresholdValue }),
      updatedAt: now,
    });
  }
}

type RankInterval = "daily" | "weekly" | "monthly" | "manual";
const RANK_SPEED: Record<RankInterval, number> = {
  daily: 0,
  weekly: 1,
  monthly: 2,
  manual: 3,
};
const faster = (a: RankInterval, b: RankInterval) =>
  RANK_SPEED[a] <= RANK_SPEED[b] ? a : b;

/**
 * FR-005a: while the rankings monitor is on, the tracker runs at least at the
 * monitor's frequency; the interval it had before is kept on the profile and
 * restored when the monitor turns off. One stored interval covers all of the
 * project's trackers.
 */
async function syncRankInterval(
  projectId: string,
  stored: RankInterval | null,
  target: "daily" | "weekly" | null,
) {
  const configs = (
    await RankTrackingRepository.getConfigsForProject(projectId)
  ).filter((c) => c.isActive);
  if (configs.length === 0) return;
  let desired: RankInterval | null = null;
  if (target) {
    const previous = stored ?? configs[0].scheduleInterval;
    if (!stored) {
      await MonitoringRepository.updateProfile(projectId, {
        previousRankInterval: previous,
      });
    }
    desired = target === "daily" ? "daily" : faster("weekly", previous);
  } else if (stored) {
    desired = stored;
    await MonitoringRepository.updateProfile(projectId, {
      previousRankInterval: null,
    });
  }
  if (!desired) return;
  for (const config of configs) {
    if (config.scheduleInterval === desired) continue;
    await RankTrackingRepository.updateConfig(config.id, projectId, {
      scheduleInterval: desired,
      nextCheckAt: resolveNextCheckAt(desired, undefined),
    });
  }
}

type AiInterval = "daily" | "weekly" | "monthly";

/**
 * While the AI visibility monitor is on, a monthly tracker runs weekly; the
 * interval it had is kept on the profile and restored when the monitor turns
 * off.
 */
async function syncAiInterval(
  projectId: string,
  stored: AiInterval | null,
  on: boolean,
) {
  const tracker = await AiVisibilityRepository.getTracker(projectId);
  if (!tracker) return;
  let desired: AiInterval | null = null;
  if (on && tracker.scheduleInterval === "monthly") {
    desired = "weekly";
    await MonitoringRepository.updateProfile(projectId, {
      previousAiInterval: stored ?? tracker.scheduleInterval,
    });
  } else if (!on && stored) {
    desired = stored;
    await MonitoringRepository.updateProfile(projectId, {
      previousAiInterval: null,
    });
  }
  if (!desired || desired === tracker.scheduleInterval) return;
  await AiVisibilityRepository.updateTracker(tracker.id, {
    scheduleInterval: desired,
    nextCheckAt: computeNextCheckAt(desired, null),
  });
}

async function saveSetup(scope: ProjectScope, input: SaveSetupInput) {
  const { projectId } = scope;
  const src = await sources(projectId);
  validateMonitors(input.monitors, src);
  await validateAssignees(scope.organizationId, input.responsibleUserIds);

  const current = await MonitoringRepository.getProfile(projectId);
  const estimate = await MonitoringCostService.estimate(projectId, {
    monitors: input.monitors,
  });
  if (estimate.totalMonthlyCredits !== input.estimateSeen.totalMonthlyCredits) {
    throw new AppError("ESTIMATE_STALE");
  }
  // Checked against the limit being saved, not the stored one.
  if (
    estimate.hosted &&
    input.monthlyCreditLimit !== null &&
    estimate.totalMonthlyCredits > input.monthlyCreditLimit
  ) {
    throw new AppError("PROJECT_LIMIT_EXCEEDED");
  }

  const now = new Date().toISOString();
  await MonitoringRepository.upsertProfile({
    projectId,
    enabled: input.enabled,
    timezone: input.timezone,
    monthlyCreditLimit: input.monthlyCreditLimit,
    preset: input.preset,
    graceUntil: null,
    enabledByUserId: current?.enabledByUserId ?? scope.userId,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  });

  if (!current) {
    await MonitoringSetupRepository.insertRules(
      ruleRows(projectId, input.preset, now),
    );
    if (scope.domain) {
      const url = `https://${scope.domain}/`;
      await MonitoringSetupRepository.insertAssets([
        {
          id: crypto.randomUUID(),
          projectId,
          type: "page",
          url,
          urlKey: canonicalUrlKey(url),
          isHome: true,
          isMoneyPage: false,
          priority: 1,
          createdAt: now,
        },
      ]);
    }
  } else if (current.preset !== input.preset) {
    await applyPreset(projectId, input.preset, now);
  }

  const byType = new Map(input.monitors.map((m) => [m.type, m]));
  const existing = new Map(
    (await MonitoringRepository.getSchedules(projectId)).map((s) => [
      s.monitor,
      s,
    ]),
  );
  for (const type of MONITOR_TYPES) {
    const setting = byType.get(type);
    const schedule = existing.get(type);
    if (!setting && !schedule) continue;
    const enabled = setting?.enabled ?? false;
    const frequency =
      setting?.frequency ??
      schedule?.frequency ??
      MONITOR_ALLOWED_FREQUENCIES[type][0];
    const turningOn = enabled && !schedule?.enabled;
    await MonitoringRepository.upsertSchedule({
      id: schedule?.id ?? crypto.randomUUID(),
      projectId,
      monitor: type,
      enabled,
      frequency,
      ...(turningOn && { nextCheckAt: now }),
    });
  }
  const rankings = byType.get("rankings");
  await syncRankInterval(
    projectId,
    current?.previousRankInterval ?? null,
    input.enabled && rankings?.enabled ? rankings.frequency : null,
  );
  await syncAiInterval(
    projectId,
    current?.previousAiInterval ?? null,
    input.enabled && !!byType.get("ai_visibility")?.enabled,
  );
  const perMonitor = new Map(
    estimate.perMonitor.map((c) => [c.type, c.monthlyCredits]),
  );
  for (const schedule of await MonitoringRepository.getSchedules(projectId)) {
    await MonitoringRepository.updateSchedule(projectId, schedule.id, {
      lastEstimatedCredits: creditsPerRun(
        perMonitor.get(schedule.monitor) ?? 0,
        schedule.frequency,
      ),
    });
  }

  await MonitoringSetupRepository.replaceResponsibleMembers(
    projectId,
    input.responsibleUserIds,
  );
  return getSetup(scope);
}

const groupKeys = (type: "keyword_group" | "prompt_group", names: string[]) =>
  names.map((n) => `${type}:${n}`);

async function saveAssets(scope: ProjectScope, input: SaveAssetsInput) {
  const { projectId } = scope;
  const now = new Date().toISOString();
  const assets = await MonitoringRepository.getAssets(projectId);
  const siteHost = scope.domain?.replace(/^www\./, "").toLowerCase() ?? null;

  // Pages: validated, same site, keyed by canonical URL. The home page stays.
  const pages = new Map<
    string,
    { url: string; isMoneyPage: boolean; priority: number }
  >();
  for (const page of input.pages) {
    const { url, error } = await validatePageUrl(page.url);
    if (error) throw new AppError("VALIDATION_ERROR", error);
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (siteHost && host !== siteHost && !host.endsWith(`.${siteHost}`)) {
      throw new AppError(
        "VALIDATION_ERROR",
        `${url} is not on ${scope.domain}.`,
      );
    }
    pages.set(canonicalUrlKey(url), { ...page, url });
  }

  // Keywords: tracked ids of this project, plus new ones added to the tracker.
  const tracked = await MonitoringSetupRepository.trackedKeywords(projectId);
  const trackedIds = new Set(tracked.map((k) => k.id));
  const keywordIds = new Set(input.keywordIds);
  for (const id of keywordIds) {
    if (!trackedIds.has(id)) {
      throw new AppError("VALIDATION_ERROR", "Unknown tracked keyword.");
    }
  }
  if (input.newKeywords?.length) {
    const config = (
      await RankTrackingRepository.getConfigsForProject(projectId)
    ).find((c) => c.isActive);
    if (!config) throw new AppError("MONITOR_SOURCE_UNAVAILABLE");
    await RankTrackingKeywordService.addKeywords(
      { configId: config.id, projectId, organizationId: scope.organizationId },
      input.newKeywords,
      { kind: "direct_user_action" },
    );
    const wanted = new Set(
      input.newKeywords.map((k) => k.trim().toLocaleLowerCase()),
    );
    for (const k of await MonitoringSetupRepository.trackedKeywords(
      projectId,
    )) {
      if (wanted.has(k.keyword.toLocaleLowerCase())) keywordIds.add(k.id);
    }
  }

  const wantedGroups = new Set([
    ...groupKeys("keyword_group", input.keywordGroups),
    ...groupKeys("prompt_group", input.promptGroups),
  ]);

  const removed: string[] = [];
  const kept = new Set<string>();
  for (const asset of assets) {
    if (asset.isHome) {
      kept.add(asset.urlKey ?? "");
      continue;
    }
    if (asset.type === "page" && asset.urlKey && pages.has(asset.urlKey)) {
      const page = pages.get(asset.urlKey)!;
      await MonitoringSetupRepository.updateAsset(projectId, asset.id, {
        isMoneyPage: page.isMoneyPage,
        priority: page.priority,
      });
      kept.add(asset.urlKey);
    } else if (
      asset.type === "keyword" &&
      asset.rankKeywordId &&
      keywordIds.has(asset.rankKeywordId)
    ) {
      kept.add(asset.rankKeywordId);
    } else if (
      (asset.type === "keyword_group" &&
        wantedGroups.has(`keyword_group:${asset.keywordGroup}`)) ||
      (asset.type === "prompt_group" &&
        wantedGroups.has(`prompt_group:${asset.aiPromptGroup}`))
    ) {
      kept.add(`${asset.type}:${asset.keywordGroup ?? asset.aiPromptGroup}`);
    } else if (asset.type !== "competitor") {
      removed.push(asset.id);
    }
  }

  const inserts: Parameters<typeof MonitoringSetupRepository.insertAssets>[0] =
    [];
  for (const [urlKey, page] of pages) {
    if (kept.has(urlKey)) continue;
    inserts.push({
      id: crypto.randomUUID(),
      projectId,
      type: "page",
      url: page.url,
      urlKey,
      isMoneyPage: page.isMoneyPage,
      priority: page.priority,
      createdAt: now,
    });
  }
  for (const id of keywordIds) {
    if (kept.has(id)) continue;
    inserts.push({
      id: crypto.randomUUID(),
      projectId,
      type: "keyword",
      rankKeywordId: id,
      createdAt: now,
    });
  }
  for (const key of wantedGroups) {
    if (kept.has(key)) continue;
    const [type, ...rest] = key.split(":");
    const name = rest.join(":");
    inserts.push({
      id: crypto.randomUUID(),
      projectId,
      type: type === "keyword_group" ? "keyword_group" : "prompt_group",
      ...(type === "keyword_group"
        ? { keywordGroup: name }
        : { aiPromptGroup: name }),
      createdAt: now,
    });
  }

  if (removed.length > 0) {
    await IncidentService.resolveSilently({
      projectId,
      reason: "asset_removed",
      assetIds: removed,
      actorUserId: scope.userId,
    });
    await MonitoringSetupRepository.deleteAssets(projectId, removed);
  }
  await MonitoringSetupRepository.insertAssets(inserts);
  return MonitoringRepository.getAssets(projectId);
}

async function saveRule(scope: ProjectScope, input: SaveRuleInput) {
  const rule = await MonitoringRepository.getRule(
    scope.projectId,
    input.ruleId,
  );
  if (!rule) throw new AppError("NOT_FOUND");
  if (RULE_DEFINITIONS[rule.kind].system) {
    throw new AppError("FORBIDDEN", "System rules cannot be edited.");
  }
  const now = new Date().toISOString();
  const patch =
    "resetToPreset" in input
      ? { thresholdValue: rule.presetValue ?? rule.thresholdValue }
      : {
          ...(input.thresholdValue !== undefined && {
            thresholdValue: input.thresholdValue,
          }),
          ...(input.minimumSample !== undefined && {
            minimumSample: input.minimumSample,
          }),
          ...(input.cooldownHours !== undefined && {
            cooldownHours: input.cooldownHours,
          }),
          ...(input.enabled !== undefined && { enabled: input.enabled }),
          ...(input.mutedUntil !== undefined && {
            mutedUntil: input.mutedUntil,
          }),
        };
  await MonitoringRepository.updateRule(scope.projectId, rule.id, {
    ...patch,
    updatedAt: now,
  });
  if ("enabled" in patch && patch.enabled === false) {
    await IncidentService.resolveSilently({
      projectId: scope.projectId,
      reason: "rule_removed",
      ruleIds: [rule.id],
      actorUserId: scope.userId,
    });
  }
  return MonitoringRepository.getRule(scope.projectId, rule.id);
}

async function saveDomainMarks(
  projectId: string,
  marks: {
    domain: string;
    mark: "watched" | "important" | "excluded" | null;
  }[],
) {
  const normalized = marks.map((m) => ({
    domain: m.domain.toLowerCase().replace(/^www\./, ""),
    mark: m.mark,
  }));
  await MonitoringSetupRepository.saveDomainMarks(projectId, normalized);
  return MonitoringSetupRepository.getDomainMarks(projectId);
}

export const MonitoringSetupService = {
  getSetup,
  saveSetup,
  saveAssets,
  saveRule,
  saveDomainMarks,
};
