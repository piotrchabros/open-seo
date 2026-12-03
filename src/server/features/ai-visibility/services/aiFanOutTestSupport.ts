import { normalizeKeyword } from "@/server/features/keywords/services/research/helpers";
import type { AiEngine } from "@/shared/ai-visibility";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { configuration } from "./aiVisibilityTestFixtures";

/**
 * Saves a tracker and one finished run with an answered answer per entry,
 * each on its own prompt. `queries` are the searches the engine listed.
 */
export async function seedFanOutAnswers(
  answers: {
    engine: AiEngine;
    queries: string[];
    collectedAt?: string;
  }[],
  projectId = "project",
) {
  const rows = configuration(
    {
      engines: [...new Set(answers.map((a) => a.engine))],
      prompts: answers.map((_, i) => ({ text: `Prompt ${i}?` })),
    },
    projectId,
  );
  const runId = `${projectId}-run`;
  await repo.saveConfiguration(rows);
  await repo.createRun(
    {
      id: runId,
      trackerId: rows.tracker.id,
      projectId,
      trigger: "manual",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt: "2026-09-05T12:00:00.000Z",
    },
    answers.map((a, i) => ({
      id: `${runId}-answer-${i}`,
      runId,
      promptId: rows.prompts[i].id,
      engine: a.engine,
      branded: false,
    })),
  );
  for (const [i, a] of answers.entries()) {
    const observationId = `${runId}-answer-${i}`;
    await repo.persistAnswer({
      observationId,
      values: {
        status: "completed",
        answerMarkdown: "A",
        collectedAt: a.collectedAt ?? "2026-09-05T12:00:00.000Z",
      },
      sources: [],
      matches: [],
      fanOutQueries: a.queries.map((query, position) => ({
        id: `${observationId}-query-${position}`,
        observationId,
        query,
        queryKey: normalizeKeyword(query),
        position: position + 1,
      })),
    });
  }
}
