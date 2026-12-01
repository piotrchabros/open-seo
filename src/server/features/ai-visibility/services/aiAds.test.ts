import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { getAiAds } from "./aiAds";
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
const window = { projectId, from: "2026-10-10", to: "2026-10-16" };

/** Saves a tracker for `engine`, then one completed observation per entry (own run), each with ad placements for its domains. */
async function seedObservations(
  engine: "chatgpt" | "google_ai_overview",
  observations: {
    collectedAt: string;
    adsCollected: boolean | null;
    domains: string[];
    answered?: false;
  }[],
) {
  const config = configuration({
    engines: [engine],
    prompts: [{ text: "Q?" }],
  });
  await repo.saveConfiguration(config);
  for (const [
    index,
    { collectedAt, adsCollected, domains, answered },
  ] of observations.entries()) {
    const observationId = `observation-${index}`;
    await repo.createRun(
      {
        id: `run-${index}`,
        trackerId: config.tracker.id,
        projectId,
        trigger: "baseline",
        status: "completed",
        locationCode: 2840,
        languageCode: "en",
        createdAt: collectedAt,
      },
      [
        {
          id: observationId,
          runId: `run-${index}`,
          promptId: config.prompts[0].id,
          engine,
          branded: false,
        },
      ],
    );
    await repo.persistAnswer({
      observationId,
      values: {
        status: "completed",
        answerMarkdown: answered === false ? null : "A",
        collectedAt,
        adsCollected,
      },
      sources: [],
      matches: [],
      placements: domains.map((advertiserDomain, position) => ({
        id: `${observationId}-${advertiserDomain}`,
        observationId,
        advertiserDomain,
        advertiserName: null,
        title: advertiserDomain,
        url: `https://${advertiserDomain}`,
        kind: "text_ad" as const,
        position,
      })),
    });
  }
}

beforeEach(() => testDb.seedProject());

describe("getAiAds", () => {
  it("reports an engine that never collected ads as not collected, not as zero ads", async () => {
    await seedObservations("chatgpt", [
      {
        collectedAt: "2026-10-12T12:00:00.000Z",
        adsCollected: null,
        domains: [],
      },
    ]);

    await expect(
      getAiAds({ ...window, engine: "chatgpt" }),
    ).resolves.toMatchObject({ collected: false });
  });

  it("ignores ads on collections with no AI answer", async () => {
    await seedObservations("google_ai_overview", [
      {
        collectedAt: "2026-10-12T12:00:00.000Z",
        adsCollected: true,
        domains: ["unanswered.com"],
        answered: false,
      },
    ]);

    await expect(
      getAiAds({ ...window, engine: "google_ai_overview" }),
    ).resolves.toMatchObject({ collected: false, placements: [] });
  });

  it("counts an advertiser as new only when its project-wide first sighting is in the window", async () => {
    await seedObservations("google_ai_overview", [
      {
        collectedAt: "2026-10-01T12:00:00.000Z",
        adsCollected: true,
        domains: ["old.com"],
      },
      {
        collectedAt: "2026-10-12T12:00:00.000Z",
        adsCollected: true,
        domains: ["old.com", "new.com"],
      },
    ]);

    await expect(
      getAiAds({ ...window, engine: "google_ai_overview" }),
    ).resolves.toMatchObject({
      collected: true,
      advertisers: 2,
      newAdvertisers: 1,
    });
  });
});
