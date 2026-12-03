import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type { CandidateEvidence } from "@/server/features/growth-actions/types";
import type { ActionSourceState } from "@/types/schemas/growthActions";

export type SignalEvidence = Omit<CandidateEvidence, "sourceKey" | "position">;
export type StoredSignal = {
  state: ActionSourceState;
  evidence: SignalEvidence[];
};

/** Analysis signals by source key; evidence keys without "<sourceKey>:". */
export async function loadSignals(projectId: string) {
  const [sources, evidence] = await Promise.all([
    GrowthActionRepository.listSources(projectId),
    GrowthActionRepository.listEvidence(projectId),
  ]);
  const signals = new Map<string, StoredSignal>();
  const keyOf = new Map<string, string>();
  for (const source of sources) {
    if (source.kind !== "analysis_signal") continue;
    signals.set(source.sourceKey, { state: source.state, evidence: [] });
    keyOf.set(source.id, source.sourceKey);
  }
  for (const row of evidence) {
    const sourceKey = row.sourceId ? keyOf.get(row.sourceId) : undefined;
    if (!sourceKey) continue;
    signals.get(sourceKey)?.evidence.push({
      evidenceKey: row.evidenceKey.slice(sourceKey.length + 1),
      kind: row.kind,
      label: row.label,
      valueText: row.valueText,
      provenance: row.provenance,
      fromDate: row.fromDate,
      observedAt: row.observedAt,
      sampleSize: row.sampleSize,
      engines: row.engines,
      href: row.href,
    });
  }
  return signals;
}

/** parseFloat of valueText; null when missing or not a number. */
export function levelOf(row: SignalEvidence | undefined) {
  const level = Number.parseFloat(row?.valueText ?? "");
  return Number.isNaN(level) ? null : level;
}

/**
 * The reference row to write: [] for a legacy drop. A stored reference is kept
 * unless the fresh one is better, so it never slides down with the window.
 */
export function referenceRow(
  signal: StoredSignal | undefined,
  fresh: SignalEvidence,
  better: "higher" | "lower",
): SignalEvidence[] {
  if (!signal || signal.state === "resolved") return [fresh];
  const stored = signal.evidence.filter((row) =>
    row.evidenceKey.startsWith("reference"),
  );
  if (stored.length === 0) return [];
  const same = stored.find((row) => row.evidenceKey === fresh.evidenceKey);
  if (!same) return [fresh];
  const before = levelOf(same);
  const now = levelOf(fresh);
  if (before === null || now === null) return [same];
  const improved = better === "higher" ? now > before : now < before;
  return [improved ? fresh : same];
}
