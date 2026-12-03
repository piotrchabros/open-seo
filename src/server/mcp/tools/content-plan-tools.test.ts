import { beforeEach, expect, it, vi } from "vitest";
import { contentTopicKeywords, contentTopics } from "@/db/schema";
import { getContentTopicsTool } from "./content-plan-tools";
import { makeToolContext, textContent } from "./tool-test-support";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 100,
}));

const projectId = "project";
const NOW = "2026-03-10T00:00:00.000Z";

const keyword = (id: string, topicId: string | null) => ({
  id,
  projectId,
  keyword: id,
  topicId,
  placement: "rule" as const,
  setAsideReason: topicId ? null : ("own_brand" as const),
  createdAt: NOW,
  updatedAt: NOW,
});

const readPage = (cursor?: string) =>
  getContentTopicsTool.handler(
    { projectId, intent: "unknown", limit: 2, cursor },
    makeToolContext({ organizationId: "organization" }),
  );

beforeEach(() => testDb.seedProject());

it("finds a topic without an intent as unknown and pages the set-aside keywords with the same cursor", async () => {
  await testDb.db.insert(contentTopics).values({
    id: "topic",
    projectId,
    name: "topic",
    origin: "user",
    recommendation: "new_page",
    reasonKey: "not_scored",
    intent: null,
    score: 50,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await testDb.db
    .insert(contentTopicKeywords)
    .values([
      keyword("aside-c", null),
      keyword("aside-a", null),
      keyword("aside-b", null),
      keyword("main", "topic"),
    ]);

  const first = await readPage();
  expect(first.structuredContent).toMatchObject({
    topics: [{ id: "topic" }],
    setAside: [{ id: "aside-a" }, { id: "aside-b" }],
    nextCursor: "2",
  });
  expect(textContent(first)).toContain("aside-a");
  expect(textContent(first)).toContain("aside-b");

  const second = await readPage("2");
  expect(second.structuredContent).toMatchObject({
    topics: [],
    setAside: [{ id: "aside-c" }],
    nextCursor: null,
  });
  expect(textContent(second)).toContain("aside-c");
  expect(textContent(second)).toContain("No more topics on this page.");
});
