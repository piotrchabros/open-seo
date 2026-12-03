import { groupBy, sortBy } from "remeda";
import type { z } from "zod";
import { ImpactComparisonRepository } from "@/server/features/growth-actions/repositories/ImpactComparisonRepository";
import { checkpointWindows } from "@/server/features/growth-actions/services/impactCapture";
import type { growthImpactSchema } from "@/types/schemas/growthActions";

type StoredRow = Awaited<
  ReturnType<typeof ImpactComparisonRepository.listRows>
>[number];

function toCheckpoint(row: StoredRow) {
  return {
    weeks: row.weeks,
    status: row.status,
    reason: row.reason,
    dueAt: row.dueAt,
    beforeFrom: row.beforeFrom,
    beforeTo: row.beforeTo,
    afterFrom: row.afterFrom,
    afterTo: row.afterTo,
    beforeValue: row.beforeValue,
    beforeSample: row.beforeSample,
    afterValue: row.afterValue,
    afterSample: row.afterSample,
    change:
      row.status === "compared" &&
      row.beforeValue !== null &&
      row.afterValue !== null
        ? Math.round((row.afterValue - row.beforeValue) * 10) / 10
        : null,
  };
}

/** The row of a completion without a target: no metric and nothing to compare. */
function withoutTarget(
  completion: Awaited<
    ReturnType<typeof ImpactComparisonRepository.listWithoutTargets>
  >[number],
) {
  return {
    ...completion,
    provisional: false,
    targetKey: "",
    targetLabel: "No linked prompt, page or keyword",
    targetRemoved: false,
    metric: null,
    checkpoints: checkpointWindows(completion.doneAt.slice(0, 10)).map(
      ({ weeks, window }): ReturnType<typeof toCheckpoint> => ({
        weeks,
        status: "not_enough_data",
        reason: "no_target",
        dueAt: completion.doneAt,
        ...window,
        beforeValue: null,
        beforeSample: null,
        afterValue: null,
        afterSample: null,
        change: null,
      }),
    ),
  };
}

/**
 * The values before and after each completed action, one row per completion,
 * target and metric, newest completion first. A completion without a target has
 * one row. Earlier completions stay listed. Only reads stored values.
 */
async function listImpact(input: z.infer<typeof growthImpactSchema>) {
  const { projectId, actionId } = input;
  const [stored, targetless] = await Promise.all([
    ImpactComparisonRepository.listRows(projectId, actionId),
    ImpactComparisonRepository.listWithoutTargets(projectId, actionId),
  ]);
  const groups = groupBy(
    stored,
    (row) => `${row.baselineId}:${row.metric}:${row.targetKey}`,
  );
  const measured = Object.values(groups).map((group) => {
    const [first] = group;
    return {
      baselineId: first.baselineId,
      actionId: first.actionId,
      actionTitle: first.actionTitle,
      actionType: first.actionType,
      actionStatus: first.actionStatus,
      doneAt: first.doneAt,
      supersededAt: first.supersededAt,
      // Search Console may still change the values before completion.
      provisional:
        first.metric.startsWith("gsc_") && first.searchFinalizedAt === null,
      targetKey: first.targetKey,
      targetLabel: first.targetLabel,
      targetRemoved:
        first.targetId === null ||
        (first.targetKind === "prompt" && first.promptId === null),
      metric: first.metric,
      checkpoints: group.map(toCheckpoint),
    };
  });

  const rows = sortBy(
    [...measured, ...targetless.map(withoutTarget)],
    [(row) => row.doneAt, "desc"],
  );
  const q = input.q?.toLowerCase();
  return {
    rows: rows.filter(
      (row) =>
        (!input.status ||
          row.checkpoints.some((c) => c.status === input.status)) &&
        (!q ||
          row.actionTitle.toLowerCase().includes(q) ||
          row.targetLabel.toLowerCase().includes(q)),
    ),
  };
}

export const ImpactService = { listImpact };
