// Pure: the target and evidence rows one sync writes for one action.
import type { growthActionEvidence, growthActionTargets } from "@/db/schema";
import type {
  ActionCandidate,
  CandidateTarget,
} from "@/server/features/growth-actions/types";
import { MAX_TARGETS } from "./auditFindings";

type StoredTarget = typeof growthActionTargets.$inferSelect;
type StoredEvidence = typeof growthActionEvidence.$inferSelect;

/**
 * `replace` makes the stored set equal the wanted one, except that the
 * snapshot of a removed prompt and what a person added stay. Otherwise missing
 * targets are only added. Both stay within the cap.
 */
export function diffTargets(
  actionId: string,
  stored: StoredTarget[],
  wanted: CandidateTarget[],
  replace: boolean,
): { targets: StoredTarget[]; deleteTargetIds: string[] } {
  const storedByKey = new Map(stored.map((row) => [row.targetKey, row]));
  const toRow = (target: CandidateTarget): StoredTarget => {
    const old = storedByKey.get(target.targetKey);
    return {
      id: old?.id ?? crypto.randomUUID(),
      actionId,
      kind: target.kind,
      targetKey: target.targetKey,
      label: target.label,
      promptId: target.promptId,
      url: target.url,
      keyword: target.keyword,
      // The upsert overwrites every column, so the stored flag is carried.
      addedByUser: old?.addedByUser ?? false,
    };
  };
  if (!replace) {
    const room = Math.max(0, MAX_TARGETS - stored.length);
    const missing = wanted.filter((t) => !storedByKey.has(t.targetKey));
    return { targets: missing.slice(0, room).map(toRow), deleteTargetIds: [] };
  }

  const wantedKeys = new Set(wanted.map((target) => target.targetKey));
  const keptIds = new Set(
    stored
      .filter(
        (row) =>
          (row.addedByUser ||
            (row.kind === "prompt" && row.promptId === null)) &&
          !wantedKeys.has(row.targetKey),
      )
      .map((row) => row.id),
  );
  const next = wanted.slice(0, Math.max(0, MAX_TARGETS - keptIds.size));
  const nextKeys = new Set(next.map((target) => target.targetKey));
  return {
    targets: next
      .map(toRow)
      .filter((row) => !sameRow(row, storedByKey.get(row.targetKey))),
    deleteTargetIds: stored
      .filter((row) => !nextKeys.has(row.targetKey) && !keptIds.has(row.id))
      .map((row) => row.id),
  };
}

/**
 * The evidence rows that differ from the stored ones, for sources that still
 * report the problem. `sourceIds` maps the action's own source keys to ids.
 */
export function diffEvidence(
  actionId: string,
  stored: StoredEvidence[],
  candidate: ActionCandidate,
  sourceIds: Map<string, string>,
): StoredEvidence[] {
  const storedByKey = new Map(stored.map((row) => [row.evidenceKey, row]));
  const reported = new Set(
    candidate.sources
      .filter((source) => source.state === "open" || source.state === "closed")
      .map((source) => source.sourceKey),
  );
  return candidate.evidence
    .filter((evidence) => reported.has(evidence.sourceKey))
    .map((evidence): StoredEvidence => {
      const old = storedByKey.get(evidence.evidenceKey);
      return {
        id: old?.id ?? crypto.randomUUID(),
        actionId,
        evidenceKey: evidence.evidenceKey,
        position: evidence.position,
        kind: evidence.kind,
        label: evidence.label,
        valueText: evidence.valueText,
        provenance: evidence.provenance,
        fromDate: evidence.fromDate,
        observedAt: evidence.observedAt,
        sampleSize: evidence.sampleSize,
        engines: evidence.engines,
        href: evidence.href,
        sourceId: sourceIds.get(evidence.sourceKey) ?? old?.sourceId ?? null,
        // The upsert overwrites every column, so the stored link is carried.
        observationId: evidence.observationId ?? old?.observationId ?? null,
      };
    })
    .filter((row) => !sameRow(row, storedByKey.get(row.evidenceKey)));
}

function sameRow<T extends object>(row: T, stored: T | undefined): boolean {
  if (!stored) return false;
  for (const key in row) {
    if (row[key] !== stored[key]) return false;
  }
  return true;
}
