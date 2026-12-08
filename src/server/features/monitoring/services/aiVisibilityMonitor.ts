import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { getTrendObservations } from "@/server/features/ai-visibility/repositories/aiVisibilityTrendRepository";
import type { DataQuality } from "@/types/schemas/monitoring";
import type { SnapshotDraft } from "../collectors/types";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { evaluateRun } from "./evaluateRun";

// The AI visibility monitor reads the tracker's own runs (FR-007): each
// finished run becomes a monitor run with the brand's mention rate and owned
// citation rate over answered, non-branded prompts, as the trend counts them.

/** Below this share of answered observations the run is partial. */
const MIN_COVERAGE = 0.9;

/** Evaluates a finished AI Visibility run. Safe to call twice. */
export async function onAiRunCompleted(aiRunId: string) {
  const aiRun = await AiVisibilityRepository.getRunById(aiRunId);
  if (!aiRun || (aiRun.status !== "completed" && aiRun.status !== "partial"))
    return;
  const { projectId } = aiRun;
  const [profile, schedule] = await Promise.all([
    MonitoringRepository.getProfile(projectId),
    MonitoringRepository.getSchedule(projectId, "ai_visibility"),
  ]);
  if (!profile?.enabled || !schedule?.enabled) return;

  const runId = `ai-${aiRunId}`;
  if (await MonitoringRepository.getRun(runId)) return;
  await MonitoringRepository.insertRun({
    id: runId,
    projectId,
    monitor: "ai_visibility",
    trigger: "ai_run",
    status: "running",
    startedAt: new Date().toISOString(),
    sourceRunId: aiRunId,
  });

  const rows = (await getTrendObservations([aiRunId])).filter(
    (r) => !r.branded,
  );
  const answered = rows.filter(
    (r) => r.status === "completed" && r.hasAnswer === 1,
  );
  const rate = (hits: number) =>
    answered.length ? Math.round((hits / answered.length) * 1000) / 10 : null;
  const quality: DataQuality =
    answered.length === 0
      ? "failed"
      : answered.length < rows.length * MIN_COVERAGE
        ? "partial"
        : "complete";
  const base = {
    scopeType: "project" as const,
    scopeKey: "project",
    assetId: null,
    textValue: null,
    periodStart: null,
    periodEnd: null,
    previousValue: null,
    sampleSize: answered.length,
    source: "ai_visibility" as const,
    dataQuality: quality,
  };
  const snapshots: SnapshotDraft[] =
    quality === "failed"
      ? []
      : [
          {
            ...base,
            metric: "brand_visibility",
            value: rate(answered.filter((r) => r.mentioned).length),
          },
          {
            ...base,
            metric: "owned_citation_rate",
            value: rate(answered.filter((r) => r.cited).length),
          },
        ];
  await evaluateRun({ projectId, runId, snapshots, quality });
}
