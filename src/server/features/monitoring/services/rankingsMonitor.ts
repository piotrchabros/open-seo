import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { beginRankCheckRun } from "@/server/features/rank-tracking/services/rankCheckRunGuards";
import { describeError } from "@/server/lib/errors";
import type { SnapshotDraft } from "../collectors/types";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { MonitoringSetupRepository } from "../repositories/MonitoringSetupRepository";
import { evaluateRun } from "./evaluateRun";
import { systemCustomer } from "./systemFindings";

// The rankings monitor reads the Rank Tracker's own runs (FR-005a): each
// completed tracker run becomes a monitor run and is evaluated, and priority
// keywords get a daily subset run when the tracker would not check them.

const BANDS = [3, 10, 20] as const;

/** Evaluates a completed tracker run. Safe to call twice for the same run. */
export async function onRankRunCompleted(rankRunId: string) {
  const rankRun = await RankTrackingRepository.getRunById(rankRunId);
  if (!rankRun || rankRun.status !== "completed") return;
  const { projectId } = rankRun;
  const [profile, schedule] = await Promise.all([
    MonitoringRepository.getProfile(projectId),
    MonitoringRepository.getSchedule(projectId, "rankings"),
  ]);
  if (!profile?.enabled || !schedule?.enabled) return;

  const runId = `rank-${rankRunId}`;
  if (await MonitoringRepository.getRun(runId)) return;
  const monitor = rankRun.isSubsetRun ? "rankings_priority" : "rankings";
  const priority = rankRun.isSubsetRun
    ? await MonitoringRepository.getSchedule(projectId, "rankings_priority")
    : null;
  await MonitoringRepository.insertRun({
    id: runId,
    projectId,
    monitor,
    trigger: "rank_run",
    status: "running",
    startedAt: new Date().toISOString(),
    sourceRunId: rankRunId,
  });

  const [rows, assets] = await Promise.all([
    RankTrackingRepository.getSnapshotsForRun(rankRunId),
    MonitoringRepository.getAssets(projectId),
  ]);
  const assetByKeyword = new Map(
    assets.flatMap((a) =>
      a.rankKeywordId ? [[a.rankKeywordId, a.id] as const] : [],
    ),
  );
  // One position per keyword: the best device reading, not found only when
  // no device found the site.
  const best = new Map<
    string,
    { position: number | null; url: string | null }
  >();
  for (const row of rows) {
    const current = best.get(row.trackingKeywordId);
    if (
      !current ||
      (row.position !== null &&
        (current.position === null || row.position < current.position))
    ) {
      best.set(row.trackingKeywordId, { position: row.position, url: row.url });
    }
  }

  const collectedAt = new Date().toISOString();
  const base = {
    previousValue: null,
    sampleSize: null,
    periodStart: null,
    periodEnd: null,
    source: "rank_tracker" as const,
    collectedAt,
  };
  const snapshots: SnapshotDraft[] = [...best].map(([keywordId, reading]) => ({
    ...base,
    metric: "position",
    scopeType: "keyword",
    scopeKey: keywordId,
    assetId: assetByKeyword.get(keywordId) ?? null,
    value: reading.position,
    textValue: reading.url,
    dataQuality: "complete",
  }));
  const partial = rankRun.keywordsChecked < rankRun.keywordsTotal;
  // Band counts describe the whole tracker, so subset runs leave them alone.
  if (!rankRun.isSubsetRun) {
    for (const band of BANDS) {
      snapshots.push({
        ...base,
        metric: `top${band}_keywords`,
        scopeType: "project",
        scopeKey: "project",
        assetId: null,
        value: [...best.values()].filter(
          (r) => r.position !== null && r.position <= band,
        ).length,
        textValue: null,
        dataQuality: partial ? "partial" : "complete",
      });
    }
  }

  await evaluateRun({
    projectId,
    runId,
    snapshots,
    quality:
      snapshots.length === 0 ? "failed" : partial ? "partial" : "complete",
    // Subset runs are the checks monitoring adds; they count against the
    // project's monthly limit at their estimate.
    ...(priority?.lastEstimatedCredits && {
      creditsUsed: priority.lastEstimatedCredits,
    }),
  });
}

/**
 * Starts tracker subset runs for priority keywords that no full run checked
 * today (FR-005). Daily rankings already check every keyword, so none start.
 */
export async function startPriorityRun(
  env: Env,
  input: { projectId: string; organizationId: string },
) {
  const { projectId } = input;
  const rankings = await MonitoringRepository.getSchedule(
    projectId,
    "rankings",
  );
  if (!rankings?.enabled || rankings.frequency === "daily") return 0;

  const assets = await MonitoringRepository.getAssets(projectId);
  const priorityIds = assets
    .map((a) => a.rankKeywordId)
    .filter((id): id is string => id !== null);
  if (priorityIds.length === 0) return 0;
  const today = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const [checked, tracked] = await Promise.all([
    MonitoringSetupRepository.keywordsCheckedByFullRunSince(
      projectId,
      priorityIds,
      today,
    ),
    MonitoringSetupRepository.trackedKeywords(projectId),
  ]);
  const configOf = new Map(tracked.map((k) => [k.id, k.configId]));
  const byConfig = new Map<string, string[]>();
  for (const id of priorityIds) {
    const configId = configOf.get(id);
    if (!configId || checked.has(id)) continue;
    byConfig.set(configId, [...(byConfig.get(configId) ?? []), id]);
  }

  let started = 0;
  for (const [configId, keywordIds] of byConfig) {
    const config = await RankTrackingRepository.getConfigById({
      configId,
      projectId,
    });
    if (!config) continue;
    try {
      const result = await beginRankCheckRun({
        workflow: env.RANK_CHECK_WORKFLOW,
        config,
        projectId,
        billingCustomer: systemCustomer(input.organizationId, projectId),
        keywordsTotal: keywordIds.length,
        keywordIds,
        trigger: "scheduled",
        workflowStartErrorMessage: "Failed to start priority keyword check",
      });
      if (result.ok) started++;
    } catch (error) {
      console.error(
        `[monitoring] priority rank check for config ${configId} failed: ${describeError(error)}`,
      );
    }
  }
  return started;
}
