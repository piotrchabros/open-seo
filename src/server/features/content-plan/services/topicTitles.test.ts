import { beforeEach, describe, expect, it, vi } from "vitest";
import { keywordMetrics } from "@/db/app.schema";
import { contentTopicKeywords } from "@/db/content-plan.schema";
import { contentTopics } from "@/db/growth-actions.schema";
import { TopicTitleService } from "./topicTitles";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const NOW = "2026-01-01T00:00:00.000Z";

/** One topic holding these keywords; volumes exist only where given. */
async function seedTopic(
  keywords: { keyword: string; impressions?: number; volume?: number }[],
) {
  await testDb.db.insert(contentTopics).values({
    id: "topic",
    projectId: "project",
    name: "Topic",
    origin: "build",
    recommendation: "new_page",
    reasonKey: "not_scored",
    score: 0,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await testDb.db.insert(contentTopicKeywords).values(
    keywords.map((k) => ({
      id: k.keyword,
      projectId: "project",
      keyword: k.keyword,
      topicId: "topic",
      placement: "rule" as const,
      searchImpressions: k.impressions,
      createdAt: NOW,
      updatedAt: NOW,
    })),
  );
  const withVolume = keywords.filter((k) => k.volume !== undefined);
  if (withVolume.length === 0) return;
  await testDb.db.insert(keywordMetrics).values(
    withVolume.map((k) => ({
      projectId: "project",
      keyword: k.keyword,
      locationCode: 2840,
      languageCode: "en",
      searchVolume: k.volume,
    })),
  );
}

describe("TopicTitleService.getTopicTitles", () => {
  beforeEach(async () => {
    await testDb.seedProject();
  });

  it("ranks by volume and skips a keyword whose stems repeat an earlier title", async () => {
    await seedTopic([
      { keyword: "running shoes", volume: 900 },
      { keyword: "running shoe", volume: 800 },
      { keyword: "trail shoes", volume: 500 },
      { keyword: "best running shoes", volume: 300 },
      { keyword: "cheap shoes", volume: 100 },
    ]);

    const result = await TopicTitleService.getTopicTitles({
      projectId: "project",
      topicId: "topic",
    });

    expect(result.titles.map((t) => t.keyword)).toEqual([
      "running shoes",
      "trail shoes",
      "best running shoes",
    ]);
    expect(result.volumesMissing).toBe(false);
  });

  it("falls back to Search Console impressions when no volumes are stored", async () => {
    await seedTopic([
      { keyword: "alpha", impressions: 10 },
      { keyword: "beta", impressions: 300 },
      { keyword: "gamma", impressions: 50 },
    ]);

    const result = await TopicTitleService.getTopicTitles({
      projectId: "project",
      topicId: "topic",
    });

    expect(result.titles.map((t) => t.keyword)).toEqual([
      "beta",
      "gamma",
      "alpha",
    ]);
    expect(result.volumesMissing).toBe(true);
  });

  it("keeps a keyword that opens with an inflected Polish question word a question", async () => {
    await seedTopic([
      { keyword: "jakie buty do biegania po asfalcie", impressions: 10 },
    ]);

    const result = await TopicTitleService.getTopicTitles({
      projectId: "project",
      topicId: "topic",
    });

    expect(result.titles[0]?.title).toBe("Jakie buty do biegania po asfalcie?");
  });
});
