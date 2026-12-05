import { aiMarketLabel } from "@/shared/ai-visibility";
import { DEFAULT_LOCATION_CODE } from "@/shared/keyword-locations";

export const AI_RESEARCH_SOURCES = ["chat_gpt", "google"] as const;
export type AiResearchSource = (typeof AI_RESEARCH_SOURCES)[number];

/** ChatGPT data exists only in US English; elsewhere Google AI Overviews. */
export function defaultAiResearchSource(market: {
  locationCode: number;
  languageCode: string;
}): AiResearchSource {
  return market.locationCode === DEFAULT_LOCATION_CODE &&
    market.languageCode === "en"
    ? "chat_gpt"
    : "google";
}

export function aiResearchSourceLabel(
  source: AiResearchSource,
  market: { locationCode: number; languageCode: string },
): string {
  return source === "chat_gpt"
    ? "ChatGPT (US, English)"
    : `Google AI Overviews (${aiMarketLabel(market)})`;
}

/** The Google keyword and monthly volume a generated prompt is based on. */
export interface AiPromptBasis {
  prompt: string;
  keyword: string;
  searchVolume: number;
}
