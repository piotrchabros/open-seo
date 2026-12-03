import { beforeEach, expect, it, vi } from "vitest";
import { asc } from "drizzle-orm";
import { aiFanOutQueries } from "@/db/schema";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { collectAiLiveBatch } from "./aiVisibilityCollection";
import { configuration, customer } from "./aiVisibilityTestFixtures";

const { testDb, trackingLiveBatch } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb(), trackingLiveBatch: vi.fn() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("cloudflare:workflows", () => ({
  NonRetryableError: class extends Error {},
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
}));
vi.mock("@/server/lib/dataforseo", () => ({
  MAX_TASKS_PER_POST: 100,
  createDataforseoClient: () => ({ aiSearch: { trackingLiveBatch } }),
  fetchAiTrackingTaskResult: vi.fn(),
}));

const runId = "run";
const market = { locationCode: 2840, languageCode: "en" };
const tasks = [
  { tag: "answer-0", prompt: "Which SEO tools?", engine: "chatgpt" },
  { tag: "answer-1", prompt: "Best rank tracker?", engine: "chatgpt" },
] as const;
const answer = (fields: object = {}) => ({
  status: "fulfilled",
  value: { status: "completed", result: { markdown: "OpenSEO", ...fields } },
});

beforeEach(async () => {
  await testDb.seedProject();
  const rows = configuration({
    engines: ["chatgpt"],
    prompts: [{ text: "Which SEO tools?" }, { text: "Best rank tracker?" }],
  });
  await repo.saveConfiguration(rows);
  await repo.createRun(
    {
      id: runId,
      trackerId: rows.tracker.id,
      projectId: "project",
      trigger: "manual",
      status: "running",
      ...market,
      createdAt: "2026-09-05T12:00:00.000Z",
    },
    rows.prompts.map((prompt, index) => ({
      id: `answer-${index}`,
      runId,
      promptId: prompt.id,
      engine: "chatgpt",
      branded: false,
    })),
  );
});

it("replaces an answer's fan-out queries on each save and saves an answer without any", async () => {
  const stored = () =>
    testDb.db
      .select()
      .from(aiFanOutQueries)
      .orderBy(asc(aiFanOutQueries.position));

  trackingLiveBatch.mockResolvedValueOnce([
    answer({ fan_out_queries: ["seo tools", "rank trackers"] }),
    answer(),
  ]);
  await collectAiLiveBatch(runId, customer, market, [...tasks]);
  expect(await stored()).toMatchObject([
    { observationId: "answer-0", query: "seo tools", position: 1 },
    { observationId: "answer-0", query: "rank trackers", position: 2 },
  ]);
  expect(await repo.getObservation("answer-1")).toMatchObject({
    status: "completed",
    answerMarkdown: "OpenSEO",
  });

  // Different queries: a missing delete would hit the unique index, and the
  // collector swallows save errors, so identical ones would pass either way.
  trackingLiveBatch.mockResolvedValueOnce([
    answer({ fan_out_queries: ["rank trackers"] }),
    answer(),
  ]);
  await collectAiLiveBatch(runId, customer, market, [...tasks]);
  expect(await stored()).toMatchObject([
    { observationId: "answer-0", query: "rank trackers", position: 1 },
  ]);
});
