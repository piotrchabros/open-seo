import { sortBy } from "remeda";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { AppError } from "@/server/lib/errors";
import type { AiAdsInput } from "@/types/schemas/ai-visibility";
import {
  listAdvertiserFirstSeen,
  listPlacements,
  listPromptAdCoverage,
} from "../repositories/aiAdsRepository";

const DAY_MS = 86_400_000;

type CoverageRow = Awaited<ReturnType<typeof listPromptAdCoverage>>[number];
type Placement = Awaited<ReturnType<typeof listPlacements>>[number];

interface AdsInsight {
  kind: "free_prompts" | "new_advertisers";
  text: string;
  prompts: { id: string; text: string }[];
}

const creativeCount = (placements: Placement[]) =>
  new Set(
    placements.map((p) => JSON.stringify([p.advertiserDomain, p.title, p.url])),
  ).size;

function freePromptsInsight(
  collectedPrompts: CoverageRow[],
): AdsInsight | null {
  const free = collectedPrompts.filter((r) => r.monetized === 0);
  if (free.length === 0) return null;

  // The topic with the most ad-free prompts; ties go to the name that sorts first.
  const freeByTopic = new Map<string, number>();
  for (const row of free) {
    freeByTopic.set(row.topic, (freeByTopic.get(row.topic) ?? 0) + 1);
  }
  const [topic, k] = sortBy(
    [...freeByTopic],
    [([, n]) => n, "desc"],
    [([name]) => name, "asc"],
  )[0];
  const m = collectedPrompts.filter((r) => r.topic === topic).length;

  return {
    kind: "free_prompts",
    text: `${free.length} of ${collectedPrompts.length} prompts still have no ads; the most free prompts are in the group "${topic}" (${k} of ${m}).`,
    prompts: free.map((r) => ({ id: r.promptId, text: r.text })),
  };
}

function newAdvertisersInsight(
  placements: Placement[],
  newDomains: Set<string>,
): AdsInsight | null {
  if (newDomains.size === 0) return null;
  const k = newDomains.size;
  const prompts = new Map<string, string>();
  for (const p of placements) {
    if (newDomains.has(p.advertiserDomain)) prompts.set(p.promptId, p.prompt);
  }
  return {
    kind: "new_advertisers",
    text: `${k} new advertiser${k === 1 ? "" : "s"} this period: ${[...newDomains].slice(0, 3).join(", ")}.`,
    prompts: [...prompts].map(([id, text]) => ({ id, text })),
  };
}

export async function getAiAds(input: AiAdsInput) {
  if (input.from > input.to)
    throw new AppError("VALIDATION_ERROR", "from must not be after to.");
  const { start, end, days } = aiDayWindow(input.from, input.to);
  const window = {
    projectId: input.projectId,
    engine: input.engine,
    start,
    end,
  };
  const base = { engine: input.engine, from: input.from, to: input.to };

  const coverage = await listPromptAdCoverage(window);
  const collectedPrompts = coverage.filter((r) => r.collected > 0);
  if (collectedPrompts.length === 0) {
    // Engines without ads and windows before tracking was enabled land here;
    // the UI shows its "not collected" state instead of these zeros.
    return {
      ...base,
      collected: false,
      monetized: { n: 0, total: 0 },
      advertisers: 0,
      creatives: { n: 0, delta: 0 },
      newAdvertisers: 0,
      insights: [] as AdsInsight[],
      placements: [] as Placement[],
    };
  }

  const prevStart = new Date(new Date(start).getTime() - days * DAY_MS);
  const [placements, previous, firstSeen] = await Promise.all([
    listPlacements(window),
    listPlacements({ ...window, start: prevStart.toISOString(), end: start }),
    listAdvertiserFirstSeen(input.projectId),
  ]);

  const domains = new Set(placements.map((p) => p.advertiserDomain));
  const newDomains = new Set(
    firstSeen
      .filter(
        (r) =>
          domains.has(r.advertiserDomain) &&
          r.firstSeen !== null &&
          r.firstSeen >= start,
      )
      .map((r) => r.advertiserDomain),
  );
  const creatives = creativeCount(placements);

  const insights = [
    freePromptsInsight(collectedPrompts),
    newAdvertisersInsight(placements, newDomains),
  ].filter((insight) => insight !== null);

  return {
    ...base,
    collected: true,
    monetized: {
      n: collectedPrompts.filter((r) => r.monetized > 0).length,
      total: collectedPrompts.length,
    },
    advertisers: domains.size,
    creatives: { n: creatives, delta: creatives - creativeCount(previous) },
    newAdvertisers: newDomains.size,
    insights,
    placements,
  };
}
