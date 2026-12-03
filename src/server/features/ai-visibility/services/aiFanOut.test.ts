import { beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  contentKeywordSources,
  contentTopicKeywords,
  projects,
} from "@/db/schema";
import type { runBatch } from "@/db/runBatch";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { getAnswerWithFanOut, getFanOutQueries } from "./aiFanOut";
import { seedFanOutAnswers } from "./aiFanOutTestSupport";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    AUTH_MODE: "local_noauth",
    DATABASE_PROVIDER: "d1",
    DATAFORSEO_API_KEY: "",
    OPENROUTER_API_KEY: "",
    GROWTH_JOB_WORKFLOW: {
      get: async () => ({ status: async () => ({ status: "running" }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch satisfies typeof runBatch,
  DB_BATCH_SIZE: 100,
}));

const projectId = "project";
const add = (query: string) =>
  ContentTopicService.addFanOutQuery({ projectId, query });

beforeEach(async () => {
  await testDb.seedProject();
});

it("counts every answer in the filters, and gives an engine without fan-out no number", async () => {
  await seedFanOutAnswers([
    { engine: "chatgpt", queries: ["best seo tools"] },
    // Older than the first stored query: it still counts as an answer.
    {
      engine: "chatgpt",
      queries: [],
      collectedAt: "2026-08-01T12:00:00.000Z",
    },
    { engine: "google_ai_mode", queries: [] },
  ]);

  const { coverage } = await getFanOutQueries({ projectId });

  expect(coverage.filter((c) => c.answered > 0)).toEqual([
    { engine: "chatgpt", supported: true, collected: 1, answered: 2 },
    {
      engine: "google_ai_mode",
      supported: false,
      collected: null,
      answered: 1,
    },
  ]);
});

it("gives one answer its queries in the engine's order, or why it has none", async () => {
  await seedFanOutAnswers([
    { engine: "chatgpt", queries: ["b", "a"] },
    { engine: "chatgpt", queries: [] },
    { engine: "google_ai_mode", queries: [] },
  ]);

  const answers = await Promise.all(
    [0, 1, 2].map((i) =>
      getAnswerWithFanOut({
        projectId,
        observationId: `${projectId}-run-answer-${i}`,
      }),
    ),
  );

  expect(answers.map((a) => a.fanOut)).toEqual([
    { status: "collected", queries: ["b", "a"] },
    { status: "not_collected", queries: [] },
    { status: "not_supported", queries: [] },
  ]);
});

it("adds one keyword however often a query is added, and refuses a query another project collected", async () => {
  await testDb.db
    .insert(projects)
    .values({ id: "other", organizationId: "organization", name: "Other" });
  await seedFanOutAnswers([{ engine: "chatgpt", queries: ["best seo tools"] }]);
  await seedFanOutAnswers(
    [{ engine: "chatgpt", queries: ["only elsewhere"] }],
    "other",
  );

  const first = await Promise.all([
    add("best seo tools"),
    add("best seo tools"),
  ]);
  const again = await add("  Best SEO Tools ");

  expect(first.filter((r) => r.alreadyAdded)).toHaveLength(1);
  expect(again).toEqual({ topicId: first[0].topicId, alreadyAdded: true });
  const keywords = await testDb.db.select().from(contentTopicKeywords);
  expect(keywords.map((k) => k.keyword)).toEqual(["best seo tools"]);
  const sources = await testDb.db
    .select()
    .from(contentKeywordSources)
    .where(eq(contentKeywordSources.keywordId, keywords[0].id));
  expect(sources.map((s) => s.source)).toEqual(["fan_out"]);
  await expect(add("only elsewhere")).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});
