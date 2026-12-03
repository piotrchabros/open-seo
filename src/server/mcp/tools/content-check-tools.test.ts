import { beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { contentItems } from "@/db/schema";
import { ContentService } from "@/server/features/content/services/ContentService";
import { saveContentSeoSchema } from "@/types/schemas/content";
import { checkArticleTool } from "./content-check-tools";
import { updateContentItemTool } from "./content-write-tools";
import { makeToolContext } from "./tool-test-support";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: vi.fn(), get: vi.fn() },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));
vi.mock("@/server/lib/scrape", () => ({ readPageMarkdown: vi.fn() }));

const projectId = "project";
const customer = {
  organizationId: "organization",
  projectId,
  userId: "user",
  userEmail: "user@example.com",
};
const context = makeToolContext({ organizationId: "organization" });

const createItem = async () =>
  (
    await ContentService.createItem({
      customer,
      origin: "optimize",
      title: "Content plan",
      sourceText: "# Content plan\n\nA content plan keeps writing on track.",
    })
  ).itemId;

const readRow = async (itemId: string) =>
  (
    await testDb.db
      .select()
      .from(contentItems)
      .where(eq(contentItems.id, itemId))
  )[0];

beforeEach(() => testDb.seedProject());

it("checks an item against its stored keyphrase without saving anything", async () => {
  const itemId = await createItem();
  await ContentService.saveSeo({
    customer,
    ...saveContentSeoSchema.parse({
      projectId,
      itemId,
      focusKeyphrase: "content plan",
    }),
  });
  const before = await readRow(itemId);

  const result = await checkArticleTool.handler({ projectId, itemId }, context);

  expect(result.structuredContent.stats.keyphraseCount).toBeGreaterThan(0);
  const after = await readRow(itemId);
  expect({
    seoScore: after.seoScore,
    scoredVersionId: after.scoredVersionId,
    updatedAt: after.updatedAt,
  }).toEqual({
    seoScore: before.seoScore,
    scoredVersionId: before.scoredVersionId,
    updatedAt: before.updatedAt,
  });
});

it("counts links to the project domain as internal when checking pasted text", async () => {
  const result = await checkArticleTool.handler(
    { projectId, text: "See [this](https://openseo.so/x) page." },
    context,
  );

  expect(result.structuredContent.stats.internalLinks).toBe(1);
});

it("rejects itemId together with text", async () => {
  const itemId = await createItem();

  await expect(
    checkArticleTool.handler({ projectId, itemId, text: "Body." }, context),
  ).rejects.toThrow(/exactly one of itemId or text/);
});

it("update_content_item saves a normalized keyphrase alone and returns the score", async () => {
  const itemId = await createItem();

  const result = await updateContentItemTool.handler(
    { projectId, itemId, focusKeyphrase: "  Content PLAN " },
    context,
  );

  const { seo } = result.structuredContent;
  expect(seo.focusKeyphrase).toBe("content plan");
  expect(seo.seoScore).not.toBeNull();
});
