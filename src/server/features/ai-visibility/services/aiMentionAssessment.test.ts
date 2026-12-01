import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as RuntimeEnv from "@/server/lib/runtime-env";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { planMentionAssessment } from "./aiMentionAssessment";
import { projectAiConfiguration } from "./aiVisibilityConfiguration";
import { configuration } from "./aiVisibilityTestFixtures";

const { testDb } = await vi.hoisted(async () => {
  const { createAiVisibilityTestDb } = await import("../aiVisibilityTestDb");
  return { testDb: await createAiVisibilityTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Without a key the plan is empty before the tracker setting is ever read.
vi.mock("@/server/lib/runtime-env", async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeEnv>()),
  getWorkersEnv: async () => ({ OPENROUTER_API_KEY: "key" }),
}));

const projectId = "project";

beforeEach(() => testDb.seedProject());

describe("planMentionAssessment", () => {
  it("skips assessment when the tracker turned it off", async () => {
    const config = configuration();
    await repo.saveConfiguration(config);
    await repo.createRun(
      {
        id: "run",
        trackerId: config.tracker.id,
        projectId,
        trigger: "baseline",
        status: "completed",
        locationCode: 2840,
        languageCode: "en",
        createdAt: "2026-09-05T12:00:00.000Z",
      },
      [
        {
          id: "observation",
          runId: "run",
          promptId: config.prompts[0].id,
          engine: "chatgpt",
          branded: false,
        },
      ],
    );
    await repo.persistAnswer({
      observationId: "observation",
      values: {
        status: "completed",
        answerMarkdown: "OpenSEO is great",
        collectedAt: "2026-09-05T12:00:00.000Z",
      },
      sources: [],
      matches: [
        {
          id: "match",
          observationId: "observation",
          name: "OpenSEO",
          domain: "openseo.so",
          own: true,
          mentioned: true,
          cited: false,
          firstMention: 0,
        },
      ],
      placements: [],
    });

    await expect(planMentionAssessment("run")).resolves.toEqual([
      ["observation"],
    ]);

    await repo.saveConfiguration(
      projectAiConfiguration({
        previous: config,
        projectId,
        projectMarket: { locationCode: 2840, languageCode: "en" },
        patch: { assessMentions: false },
        now: "2026-09-06T12:00:00.000Z",
      }).rows,
    );

    await expect(planMentionAssessment("run")).resolves.toEqual([]);
  });
});
