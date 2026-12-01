import { beforeEach, describe, expect, it, vi } from "vitest";
import { aiMatchAssessments } from "@/db/schema";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import {
  loadAiVisibilityMetrics,
  loadAiVisibilityMovers,
} from "./aiVisibilityMetrics";
import { configuration } from "./aiVisibilityTestFixtures";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const projectId = "project";
const createdAt = "2026-10-01T12:00:00.000Z";

/** One completed run with a chatgpt answer per entry; each lists first-mention offsets, `null` for not mentioned. */
async function seedRun(
  answers: { own: number | null; rivals: number[]; cited?: boolean }[],
) {
  const config = configuration({ engines: ["chatgpt"], prompts: [] });
  const prompts = answers.map((_, index) => ({
    id: `prompt-${index}`,
    trackerId: config.tracker.id,
    topic: "General",
    text: `Question ${index}?`,
    paused: false,
    archived: false,
    createdAt,
  }));
  await repo.saveConfiguration({ ...config, prompts });
  await repo.createRun(
    {
      id: "run",
      trackerId: config.tracker.id,
      projectId,
      trigger: "baseline",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt,
    },
    prompts.map((prompt, index) => ({
      id: `observation-${index}`,
      runId: "run",
      promptId: prompt.id,
      engine: "chatgpt",
      branded: false,
    })),
  );
  for (const [index, answer] of answers.entries()) {
    const observationId = `observation-${index}`;
    const brands = [
      { name: "OpenSEO", domain: "openseo.so", own: true, at: answer.own },
      ...answer.rivals.map((at, rival) => ({
        name: `Rival ${rival}`,
        domain: `rival${rival}.com`,
        own: false,
        at,
      })),
    ];
    await repo.persistAnswer({
      observationId,
      values: { status: "completed", answerMarkdown: "Answer" },
      sources: [],
      matches: brands.map(({ at, ...brand }) => ({
        id: brand.own ? `match-${index}-own` : crypto.randomUUID(),
        observationId,
        ...brand,
        mentioned: at !== null,
        cited: brand.own && (answer.cited ?? false),
        firstMention: at,
      })),
    });
  }
}

beforeEach(() => testDb.seedProject());

describe("AI visibility metrics", () => {
  it("averages own position over mentioned answers and rates visibility over completed ones", async () => {
    await seedRun([
      { own: 50, rivals: [0, 10] },
      { own: 0, rivals: [20] },
      { own: null, rivals: [5] },
    ]);

    const metrics = await loadAiVisibilityMetrics({
      projectId,
      from: "2026-09-28",
      to: "2026-10-04",
    });

    expect(metrics.overall).toMatchObject({ avgPosition: 2, visibility: 66.7 });
  });

  it("splits own-brand citations by assessed quality", async () => {
    await seedRun([
      { own: 0, rivals: [], cited: true },
      { own: 0, rivals: [], cited: true },
      { own: 0, rivals: [], cited: true },
      { own: 0, rivals: [] },
    ]);
    const assessment = (
      index: number,
      citationQuality: "primary" | "none" | "passing",
    ) => ({
      matchId: `match-${index}-own`,
      sentiment: "neutral" as const,
      citationQuality,
      model: "test",
      assessedAt: createdAt,
    });
    // Answer 3 is mentioned but not cited, so its "passing" does not count.
    await testDb.db
      .insert(aiMatchAssessments)
      .values([
        assessment(0, "primary"),
        assessment(1, "none"),
        assessment(3, "passing"),
      ]);

    const metrics = await loadAiVisibilityMetrics({
      projectId,
      from: "2026-09-28",
      to: "2026-10-04",
    });

    expect(metrics.overall.citationQuality).toEqual({
      primary: 1,
      supporting: 0,
      passing: 0,
      unassessed: 2,
    });
  });

  it("ranks the brand among tracked brands by visibility", async () => {
    await seedRun([
      { own: 50, rivals: [0, 10] },
      { own: 0, rivals: [20] },
      { own: null, rivals: [5] },
    ]);

    const metrics = await loadAiVisibilityMetrics({
      projectId,
      from: "2026-09-28",
      to: "2026-10-04",
    });

    expect(metrics.brandRank).toEqual({ position: 3, brands: 3 });
  });

  it("holds back movers for windows under seven days", async () => {
    await expect(
      loadAiVisibilityMovers({
        projectId,
        from: "2026-10-01",
        to: "2026-10-03",
      }),
    ).resolves.toMatchObject({ eligible: false, reason: "min_7_days" });
  });

  it("explains empty movers when the previous window has no finished runs", async () => {
    await seedRun([{ own: 0, rivals: [] }]);

    await expect(
      loadAiVisibilityMovers({
        projectId,
        from: "2026-10-01",
        to: "2026-10-07",
      }),
    ).resolves.toMatchObject({
      eligible: false,
      reason: "no_previous_runs",
      movers: [],
    });
  });
});
