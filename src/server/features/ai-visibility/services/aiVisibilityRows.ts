import { groupByProp } from "remeda";
import type { AiObservationRow } from "@/shared/ai-visibility";
import type {
  AiVisibilityRepository as repo,
  ObservationWithPrompt,
} from "../repositories/AiVisibilityRepository";
import { publicAiAnswerError } from "./aiVisibilityErrors";

export type Evidence = Awaited<ReturnType<typeof repo.getEvidence>>;

export function rowsFor(
  observations: ObservationWithPrompt[],
  evidence: Evidence,
): AiObservationRow[] {
  const sources = groupByProp(evidence.sources, "observationId");
  const matches = groupByProp(evidence.matches, "observationId");
  return observations.map((o) => ({
    id: o.id,
    runId: o.runId,
    promptId: o.promptId,
    prompt: o.prompt,
    topic: o.topic,
    branded: o.branded,
    engine: o.engine,
    status: o.status,
    answerStatus:
      o.status !== "completed"
        ? null
        : o.answerMarkdown
          ? "answered"
          : "no_answer",
    collectedAt: o.collectedAt,
    error: publicAiAnswerError(o.error),
    citationCount: sources[o.id]?.length ?? 0,
    brands: (matches[o.id] ?? []).map((m) => ({
      // Runs collected before the aiBrands fallback stored "" for unnamed competitors.
      name: m.name || m.domain,
      domain: m.domain,
      own: m.own,
      mentioned: m.mentioned,
      cited: m.cited,
      firstMention: m.firstMention,
      sentiment: m.sentiment,
      citationQuality: m.citationQuality,
    })),
  }));
}
