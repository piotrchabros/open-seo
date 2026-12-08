import { describeError } from "@/server/lib/errors";
import { evaluate, type SnapshotInput } from "@/shared/monitoring/evaluate";
import {
  PAID_MONITORS,
  type DataQuality,
  type MonitorType,
  type SkipReason,
} from "@/types/schemas/monitoring";
import type { SnapshotDraft } from "../collectors/types";
import { IncidentRepository } from "../repositories/IncidentRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { MonitoringSetupRepository } from "../repositories/MonitoringSetupRepository";
import { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";
import { refreshHealthScore } from "./healthScore";
import { IncidentService, type NotificationIntent } from "./IncidentService";
import { sendMonitoringNotifications } from "./monitoringNotifications";
import { applyCreditLimitFinding, applySourceFinding } from "./systemFindings";

// The shared tail of every monitor run, workflow or tracker driven:
// store → baseline gate → evaluate → schedule bookkeeping → notify.

/** The schedule whose baseline and freshness a run updates. */
const SCHEDULE_FOR: Partial<Record<MonitorType, MonitorType>> = {
  rankings_priority: "rankings",
};

/** Monitors that read a connected Google source. */
const SOURCE_OF: Partial<Record<MonitorType, "gsc" | "ga4">> = {
  search_console: "gsc",
  analytics: "ga4",
};

/** Prior complete values kept per metric and scope for comparisons. */
const HISTORY_DEPTH = 4;
const HISTORY_DAYS = 120;

export async function storeRun(input: {
  projectId: string;
  runId: string;
  snapshots: SnapshotDraft[];
  quality: DataQuality;
  creditsUsed?: number;
  errorMessage?: string | null;
  skipReason?: SkipReason | null;
}) {
  const now = new Date().toISOString();
  const run = await MonitoringRepository.getRun(input.runId);
  if (!run || run.projectId !== input.projectId) return null;
  // A failed or skipped run keeps no measurements (FR-004).
  const rows =
    input.quality === "failed" || input.skipReason
      ? []
      : input.snapshots.map((s) => ({
          id: crypto.randomUUID(),
          projectId: input.projectId,
          runId: input.runId,
          metric: s.metric,
          scopeType: s.scopeType,
          scopeKey: s.scopeKey,
          assetId: s.assetId,
          collectedAt: s.collectedAt ?? run.startedAt,
          periodStart: s.periodStart,
          periodEnd: s.periodEnd,
          value: s.value,
          textValue: s.textValue,
          previousValue: s.previousValue,
          sampleSize: s.sampleSize,
          source: s.source,
          dataQuality: s.dataQuality,
        }));
  await MonitoringRepository.replaceRunSnapshots(
    input.projectId,
    input.runId,
    rows,
  );
  if (input.skipReason) {
    const schedule = await MonitoringRepository.getSchedule(
      input.projectId,
      SCHEDULE_FOR[run.monitor] ?? run.monitor,
    );
    if (schedule) {
      await MonitoringRepository.updateSchedule(input.projectId, schedule.id, {
        lastSkipReason: input.skipReason,
      });
    }
  }
  await MonitoringRepository.updateRun(input.projectId, input.runId, {
    status: input.skipReason ? "skipped" : input.quality,
    finishedAt: now,
    errorMessage: input.errorMessage ?? null,
    ...(input.creditsUsed !== undefined && { creditsUsed: input.creditsUsed }),
  });
  return run;
}

async function evaluationContext(
  projectId: string,
  monitor: MonitorType,
  before: string,
  snapshots: SnapshotInput[],
) {
  const metrics = [...new Set(snapshots.map((s) => s.metric))];
  const [history, open, assets] = await Promise.all([
    MonitoringRepository.completeHistory({
      projectId,
      metrics,
      before,
      sinceDays: HISTORY_DAYS,
      perScope: HISTORY_DEPTH,
    }),
    IncidentRepository.findOpen(projectId),
    MonitoringRepository.getAssets(projectId),
  ]);
  // Snapshot comparisons: a collector that sets no previous value compares
  // with the preceding complete one.
  const withPrevious = snapshots.map((s) => ({
    ...s,
    previousValue:
      s.previousValue ?? history.get(`${s.metric}|${s.scopeKey}`)?.[0] ?? null,
  }));
  const isRankings = monitor === "rankings" || monitor === "rankings_priority";
  const isBacklinks = monitor === "backlinks";
  const [keywords, backlinkState] = await Promise.all([
    isRankings ? MonitoringSetupRepository.trackedKeywords(projectId) : [],
    isBacklinks
      ? BacklinkStateRepository.evaluationState(projectId, before)
      : { domains: [], changes: [] },
  ]);
  return {
    snapshots: withPrevious,
    history,
    openBaselines: new Map(open.map((i) => [i.incidentKey, i.baselineValue])),
    assets: new Map(
      assets.map((a) => [
        a.id,
        {
          id: a.id,
          url: a.url,
          urlKey: a.urlKey,
          isHome: a.isHome,
          isMoneyPage: a.isMoneyPage,
        },
      ]),
    ),
    keywordLabels: new Map(keywords.map((k) => [k.id, k.keyword])),
    domains: backlinkState.domains,
    changes: backlinkState.changes,
    now: new Date().toISOString(),
  };
}

/**
 * Evaluates a stored run: the first complete run of a monitor is its baseline
 * and raises nothing; runs during the profile's grace period raise nothing.
 * Returns the notification intents it delivered.
 */
export async function evaluateStoredRun(input: {
  projectId: string;
  runId: string;
  quality: DataQuality;
  skipReason?: SkipReason | null;
}): Promise<NotificationIntent[]> {
  const intents = await evaluateIncidents(input);
  await afterIncidents("health score", () =>
    refreshHealthScore(input.projectId),
  );
  return intents;
}

/**
 * Work after the incidents are committed must not throw: a retried step
 * would find them already applied and return no notifications.
 */
async function afterIncidents<T>(label: string, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    console.error(`[monitoring] ${label} failed: ${describeError(error)}`);
    return null;
  }
}

async function evaluateIncidents(input: {
  projectId: string;
  runId: string;
  quality: DataQuality;
  skipReason?: SkipReason | null;
}): Promise<NotificationIntent[]> {
  const run = await MonitoringRepository.getRun(input.runId);
  if (!run || run.projectId !== input.projectId) return [];
  // A disconnected source raises its warning and leaves every other open
  // incident as it is: nothing was measured.
  const source = SOURCE_OF[run.monitor];
  if (input.skipReason === "source_disconnected" && source) {
    return applySourceFinding({
      projectId: input.projectId,
      runId: run.id,
      source,
      connected: false,
    });
  }
  if (input.quality === "failed" || input.skipReason) return [];
  const [profile, schedule] = await Promise.all([
    MonitoringRepository.getProfile(input.projectId),
    MonitoringRepository.getSchedule(
      input.projectId,
      SCHEDULE_FOR[run.monitor] ?? run.monitor,
    ),
  ]);
  if (!profile?.enabled || !schedule) return [];
  const now = new Date().toISOString();
  await MonitoringRepository.updateSchedule(input.projectId, schedule.id, {
    lastSuccessAt: now,
    lastSkipReason: null,
  });
  // Read again: clears a disconnected warning.
  const reconnected = source
    ? await applySourceFinding({
        projectId: input.projectId,
        runId: run.id,
        source,
        connected: true,
      })
    : [];
  if (!schedule.baselineRunId || schedule.baselineRunId === run.id) {
    if (input.quality === "complete") {
      await MonitoringRepository.updateSchedule(input.projectId, schedule.id, {
        baselineRunId: run.id,
      });
    }
    return reconnected;
  }
  if (profile.graceUntil && profile.graceUntil > now) return reconnected;

  const stored = await MonitoringRepository.getRunSnapshots(
    input.projectId,
    run.id,
  );
  const ctx = await evaluationContext(
    input.projectId,
    run.monitor,
    run.startedAt,
    stored,
  );
  const rules = (await MonitoringRepository.getRules(input.projectId)).filter(
    (r) => r.enabled,
  );
  const findings = rules.flatMap((rule) => evaluate(rule, ctx));
  const [assignee] = await MonitoringRepository.getResponsibleUserIds(
    input.projectId,
  );
  const intents = await IncidentService.applyFindings({
    projectId: input.projectId,
    runId: run.id,
    findings,
    rules,
    defaultAssigneeUserId: assignee ?? null,
  });
  intents.push(...reconnected);
  // A paid run that ran clears its credit-limit warning.
  if (PAID_MONITORS.includes(run.monitor) && run.trigger !== "manual") {
    const cleared = await afterIncidents("credit limit finding", () =>
      applyCreditLimitFinding({
        projectId: input.projectId,
        runId: run.id,
        monitor: run.monitor,
        reason: null,
      }),
    );
    intents.push(...(cleared ?? []));
  }
  return intents;
}

/** The whole tail in one call, for tracker-driven runs. */
export async function evaluateRun(input: {
  projectId: string;
  runId: string;
  snapshots: SnapshotDraft[];
  quality: DataQuality;
  creditsUsed?: number;
}) {
  const run = await storeRun(input);
  if (!run) return;
  const intents = await evaluateStoredRun(input);
  await sendMonitoringNotifications({
    projectId: input.projectId,
    runId: input.runId,
    intents,
  });
}
