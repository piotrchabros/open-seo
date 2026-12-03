import { listPromptAdCoverage } from "@/server/features/ai-visibility/repositories/aiAdsRepository";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { PromptIntelligenceService } from "@/server/features/prompt-intelligence/services/PromptIntelligenceService";
import { AppError } from "@/server/lib/errors";
import { AI_AD_ENGINES } from "@/shared/ai-visibility";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import {
  ContentRepository as repo,
  type RecommendationCandidate,
} from "../repositories/ContentRepository";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 28;
const WRITE_MIN_PRIORITY = 3;

// Scores sort the list (priority DESC). A write row scores by prompt priority,
// then by visibility gap, so it stays below 6000 and above the sponsor rows.
const PUBLISH_SCORE = 6000;
const INDEX_SCORE = 5500;
const GAP_BASE_SCORE = 5000;
const OPTIMIZE_SCORE = 2500;
const SPONSOR_BASE_SCORE = 1000;

/**
 * Rebuilds the project's open recommendations from its prompts, content items,
 * citations and ad coverage, and promotes published items to `tracked`.
 */
export async function refreshRecommendations(projectId: string): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const to = nowIso.slice(0, 10);
  const from = new Date(now.getTime() - (WINDOW_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const { start, end } = aiDayWindow(from, to);

  const items = await repo.listForRules(projectId);
  const urls = items.flatMap((i) =>
    i.publicationUrl ? [i.publicationUrl] : [],
  );
  const [intelligence, citations, coverage] = await Promise.all([
    PromptIntelligenceService.getPromptIntelligence({
      projectId,
      from,
      to,
      archived: false,
    }),
    repo.citationCounts(projectId, urls),
    Promise.all(
      AI_AD_ENGINES.map((engine) =>
        listPromptAdCoverage({ projectId, engine, start, end }),
      ),
    ),
  ]);

  const citationsOf = (url: string | null) =>
    url ? (citations.get(url) ?? 0) : 0;
  const trackedIds = items
    .filter(
      (i) =>
        i.status === "published" &&
        (citationsOf(i.publicationUrl) > 0 ||
          (i.promptId !== null && i.indexState === "indexed")),
    )
    .map((i) => i.id);
  await repo.promoteTracked(projectId, trackedIds, nowIso);

  const rows: RecommendationCandidate[] = [];
  const promptsWithItems = new Set(items.map((i) => i.promptId));
  for (const p of intelligence.prompts) {
    if (
      p.priority === null ||
      p.priority < WRITE_MIN_PRIORITY ||
      promptsWithItems.has(p.promptId)
    )
      continue;
    rows.push({
      type: "write",
      source: "visibility",
      promptId: p.promptId,
      contentItemId: null,
      url: null,
      reasonKey: p.visibility === 0 ? "brand_absent" : "no_content",
      priority: p.priority * 1000 + (100 - Math.round(p.visibility ?? 0)),
      dedupeKey: `write:${p.promptId}`,
    });
  }

  const optimizeBefore = new Date(
    now.getTime() - WINDOW_DAYS * DAY_MS,
  ).toISOString();
  const revised = new Set(
    items.flatMap((i) => (i.revisesItemId ? [i.revisesItemId] : [])),
  );
  for (const i of items) {
    const item = { promptId: i.promptId, contentItemId: i.id };
    if (i.status === "ready")
      rows.push({
        ...item,
        type: "publish",
        source: "visibility",
        url: null,
        reasonKey: "ready_not_published",
        priority: PUBLISH_SCORE,
        dedupeKey: `publish:${i.id}`,
      });
    if (i.status !== "published" && i.status !== "tracked") continue;
    // A pending submission (`submitted`) is not nagged about.
    if (i.indexState !== "submitted" && i.indexState !== "indexed")
      rows.push({
        ...item,
        type: "index",
        source: "visibility",
        url: i.publicationUrl,
        reasonKey:
          i.indexState === "not_indexed" ? "not_indexed" : "not_submitted",
        priority: INDEX_SCORE,
        dedupeKey: `index:${i.id}`,
      });
    // A revision exists, so the optimize recommendation is done.
    if (
      !revised.has(i.id) &&
      i.publishedAt !== null &&
      i.publishedAt <= optimizeBefore &&
      citationsOf(i.publicationUrl) === 0
    )
      rows.push({
        ...item,
        type: "optimize",
        source: "visibility",
        url: i.publicationUrl,
        reasonKey: "no_citations_4_weeks",
        priority: OPTIMIZE_SCORE,
        dedupeKey: `optimize:${i.id}`,
      });
  }

  // Informational only (FR-095): an engine collected ads for the prompt and
  // none showed. Ad coverage includes archived prompts, so only unarchived
  // prompts from the intelligence list count.
  const promptPriority = new Map(
    intelligence.prompts.map((p) => [p.promptId, p.priority]),
  );
  const sponsored = new Set<string>();
  for (const row of coverage.flat()) {
    if (row.collected === 0 || row.monetized > 0) continue;
    if (!promptPriority.has(row.promptId) || sponsored.has(row.promptId))
      continue;
    sponsored.add(row.promptId);
    rows.push({
      type: "sponsor",
      source: "ads",
      promptId: row.promptId,
      contentItemId: null,
      url: null,
      reasonKey: "no_ads_collected_engine",
      priority:
        SPONSOR_BASE_SCORE + (promptPriority.get(row.promptId) ?? 1) * 10,
      dedupeKey: `sponsor:${row.promptId}`,
    });
  }

  await repo.upsertRecommendations(projectId, rows, nowIso);
}

/** Never throws: for workflow hooks. Returns null so it can be a pgStep result. */
export async function refreshRecommendationsQuietly(
  projectId: string,
): Promise<null> {
  try {
    await refreshRecommendations(projectId);
  } catch (error) {
    console.error("content.recommendations.refresh failed:", projectId, error);
  }
  return null;
}

/** Never throws: runs at the end of an AI visibility run. */
export async function refreshRecommendationsAfterAiRun(
  runId: string,
): Promise<null> {
  try {
    const run = await AiVisibilityRepository.getRunInternal(runId);
    if (run) await refreshRecommendations(run.projectId);
  } catch (error) {
    console.error("content.recommendations.refresh failed:", runId, error);
  }
  return null;
}

/** Shares the `write:<promptId>` key, so one prompt never has two write rows. */
export async function addGapRecommendation(
  projectId: string,
  input: { promptId: string; gapPct: number },
): Promise<{ recommendationId: string }> {
  // The prompt text is shown with the row, so it must belong to this project.
  if (!(await repo.getPromptText(projectId, input.promptId)))
    throw new AppError("NOT_FOUND", "Prompt not found.");
  if (await repo.hasItemForPrompt(projectId, input.promptId))
    throw new AppError(
      "CONFLICT",
      "An article for this prompt already exists.",
    );
  const recommendationId = await repo.upsertGapRecommendation(
    projectId,
    {
      type: "write",
      source: "brand_gap",
      promptId: input.promptId,
      contentItemId: null,
      url: null,
      reasonKey: "brand_gap",
      priority: GAP_BASE_SCORE + Math.round(input.gapPct),
      dedupeKey: `write:${input.promptId}`,
    },
    new Date().toISOString(),
  );
  if (!recommendationId)
    throw new AppError(
      "CONFLICT",
      "This recommendation was dismissed or completed. Reopen it in Actions.",
    );
  return { recommendationId };
}
