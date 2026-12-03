import { beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { contentItems } from "@/db/schema";
import { saveContentSeoSchema } from "@/types/schemas/content";
import { ContentService } from "./ContentService";

const { testDb, readPageMarkdown } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    readPageMarkdown: vi.fn(),
  };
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
vi.mock("@/server/lib/scrape", () => ({ readPageMarkdown }));

const customer = {
  organizationId: "organization",
  projectId: "project",
  userId: "user",
  userEmail: "user@example.com",
};

const ref = (itemId: string) => ({
  organizationId: "organization",
  projectId: "project",
  itemId,
});

const createPasted = async (title: string) =>
  (
    await ContentService.createItem({
      customer,
      origin: "optimize",
      title,
      sourceText: `# ${title}\n\nSome body text for the article.`,
    })
  ).itemId;

beforeEach(async () => {
  await testDb.seedProject();
});

it("saving a version rescores the item", async () => {
  const itemId = await createPasted("Content plan");
  const view = await ContentService.saveVersion({
    customer,
    itemId,
    bodyMarkdown: "# Content plan\n\nA different body about planning.",
  });

  const [row] = await testDb.db
    .select()
    .from(contentItems)
    .where(eq(contentItems.id, itemId));
  expect(row.scoredVersionId).toBe(view.latest?.id);
  expect(row.seoScore).not.toBeNull();
  expect(row.readabilityScore).not.toBeNull();
});

it("viewing an item scored before scores existed scores it", async () => {
  const itemId = await createPasted("Content plan");
  await testDb.db
    .update(contentItems)
    .set({ seoScore: null, readabilityScore: null, scoredVersionId: null })
    .where(eq(contentItems.id, itemId));

  const view = await ContentService.getItem(ref(itemId));

  expect(view.seo.seoScore).not.toBeNull();
  const [row] = await testDb.db
    .select()
    .from(contentItems)
    .where(eq(contentItems.id, itemId));
  expect(row.scoredVersionId).toBe(view.latest?.id);
});

it("items with the same keyphrase list each other as used", async () => {
  const a = await createPasted("Plan A");
  const b = await createPasted("Plan B");
  await ContentService.saveSeo({
    customer,
    ...saveContentSeoSchema.parse({
      ...ref(a),
      focusKeyphrase: "Content plan",
    }),
  });
  await ContentService.saveSeo({
    customer,
    ...saveContentSeoSchema.parse({
      ...ref(b),
      focusKeyphrase: "  content   PLAN ",
    }),
  });

  expect((await ContentService.getItem(ref(a))).usedKeyphrases).toEqual([
    { itemId: b, title: "Plan B" },
  ]);
  expect((await ContentService.getItem(ref(b))).usedKeyphrases).toEqual([
    { itemId: a, title: "Plan A" },
  ]);
});

it("a page imported by URL keeps its title, meta description and slug", async () => {
  readPageMarkdown.mockResolvedValue({
    url: "https://openseo.so/blog/Content-Plan_Guide.html",
    title: " Content plan guide ",
    metaDescription: "How to plan content.",
    markdown: "# Content plan\n\nBody text.",
  });
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "optimize",
    sourceUrl: "https://openseo.so/blog/x",
  });

  const { seo } = await ContentService.getItem(ref(itemId));
  expect(seo).toMatchObject({
    seoTitle: "Content plan guide",
    metaDescription: "How to plan content.",
    slug: "content-plan-guide",
  });
  expect(seo.seoScore).not.toBeNull();
});
