import { groupBy } from "remeda";
import type { z } from "zod";
import { ImpactComparisonRepository } from "@/server/features/growth-actions/repositories/ImpactComparisonRepository";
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

/**
 * The values before and after each completed action, one row per completion,
 * target and metric. Earlier completions stay listed. Only reads stored values.
 */
async function listImpact(input: z.infer<typeof growthImpactSchema>) {
  const stored = await ImpactComparisonRepository.listRows(
    input.projectId,
    input.actionId,
  );
  const groups = groupBy(
    stored,
    (row) => `${row.baselineId}:${row.metric}:${row.targetKey}`,
  );
  const rows = Object.values(groups).map((group) => {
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
