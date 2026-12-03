// Proof that AI visibility and citation drops are over: the prompt is back at
// the level of the window before the drop.
import { compareAiPrompts } from "@/server/features/ai-visibility/services/aiVisibilityTrend";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { levelOf, type StoredSignal } from "./signalEvidence";

/** Percentage points of visibility or citation rate. */
export const MIN_DROP = 20;
export const SMALL_SAMPLE_ANSWERS = 10;

/** Stored drops whose prompt is back at the level of the window before the drop. */
export async function clearedDrops(input: {
  projectId: string;
  signals: Map<string, StoredSignal>;
  reported: Set<string>;
  live: Map<string, unknown>;
  failedPrompts: Set<string>;
  window: { start: string; end: string };
}): Promise<string[]> {
  const candidates = [...input.signals].flatMap(([sourceKey, signal]) => {
    const [, kind, promptId] = sourceKey.split(":");
    const metric =
      kind === "visibility-drop"
        ? ("mention" as const)
        : kind === "citation-drop"
          ? ("citation" as const)
          : null;
    const ref = signal.evidence.find((row) => row.evidenceKey === "reference");
    if (!metric || !promptId || !ref) return [];
    if (signal.state === "resolved" || input.reported.has(sourceKey)) return [];
    if (!input.live.has(promptId) || input.failedPrompts.has(promptId))
      return [];
    if (levelOf(ref) === null || !ref.fromDate || !ref.observedAt) return [];
    if (ref.sampleSize === null) return [];
    const { start, end } = aiDayWindow(
      ref.fromDate,
      ref.observedAt.slice(0, 10),
    );
    return [{ sourceKey, promptId, metric, window: { start, end }, ref }];
  });
  const compared = await compareAiPrompts({
    projectId: input.projectId,
    current: input.window,
    references: candidates.map(({ promptId, metric, window }) => ({
      promptId,
      metric,
      window,
    })),
  });
  return candidates.flatMap(({ sourceKey, ref }, index) => {
    const result = compared[index];
    if (!result) return [];
    const enough =
      result.answers >= SMALL_SAMPLE_ANSWERS &&
      result.previousAnswers >= SMALL_SAMPLE_ANSWERS &&
      result.previousAnswers >= (ref.sampleSize ?? 0);
    return enough && result.change >= -MIN_DROP / 2 ? [sourceKey] : [];
  });
}
