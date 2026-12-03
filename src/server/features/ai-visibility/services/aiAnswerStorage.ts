import type { AiBrand } from "@/shared/ai-visibility";
import type { ParsedAiAnswer } from "../providers/dataforseoEvidence";
import type { SponsoredPlacement } from "../providers/dataforseoSponsored";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { matchAiBrand } from "./aiVisibilityMatching";

/** Saves one answer with its citations and brand results. */
export async function saveAiAnswer(
  observationId: string,
  answer: ParsedAiAnswer,
  brands: AiBrand[],
  sponsored: { placements: SponsoredPlacement[] } | null = null,
) {
  await repo.persistAnswer({
    observationId,
    values: {
      status: "completed",
      collectedAt: answer.collectedAt ?? new Date().toISOString(),
      answerMarkdown: answer.answerMarkdown,
      error: null,
      adsCollected: sponsored ? sponsored.placements.length > 0 : null,
    },
    sources: answer.citations.map((citation) => ({
      id: crypto.randomUUID(),
      observationId,
      ...citation,
    })),
    matches: brands.map((brand) => ({
      id: crypto.randomUUID(),
      observationId,
      ...brand,
      ...matchAiBrand(answer, brand),
    })),
    placements: (sponsored?.placements ?? []).map((placement) => ({
      id: crypto.randomUUID(),
      observationId,
      ...placement,
    })),
    fanOutQueries: answer.fanOutQueries.map((query) => ({
      id: crypto.randomUUID(),
      observationId,
      ...query,
    })),
  });
}
