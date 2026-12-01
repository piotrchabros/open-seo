import type { AiEngine } from "@/shared/ai-visibility";

/**
 * Relative weight of each engine when blending per-engine visibility into one
 * score. Weights sum to 1.
 *
 * Equal on purpose: public usage figures are not comparable across engines.
 * As of 2026-12-01, ChatGPT reports weekly users (about 900M, Feb 2026), the
 * Gemini app and Google AI Overviews report monthly users, AI Mode figures are
 * only in secondary coverage, and Claude has no company-confirmed user count.
 * Revisit once comparable figures exist.
 */
export const ENGINE_WEIGHTS: Record<AiEngine, number> = {
  chatgpt: 1 / 6,
  gemini: 1 / 6,
  google_ai_overview: 1 / 6,
  google_ai_mode: 1 / 6,
  claude: 1 / 6,
  perplexity: 1 / 6,
};

/** Short note for the UI tooltip explaining where the weights come from. */
export const ENGINE_WEIGHTS_SOURCE =
  "Engines are weighted equally because public usage figures are not comparable across them.";

/** YYYY-MM-DD the weights were last reviewed. */
export const ENGINE_WEIGHTS_AS_OF = "2026-12-01";
