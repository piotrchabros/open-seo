import { eq } from "drizzle-orm";
import { countBy } from "remeda";
import { beforeEach, expect, it, vi } from "vitest";
import {
  contentPlanItems,
  contentTopics,
  growthActions,
  growthActionTargets,
} from "@/db/schema";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import {
  growthActionTestSupport,
  day,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { ContentService } from "@/server/features/content/services/ContentService";
import { actionKeyContentTopic, actionKeyOptimize } from "@/shared/action-keys";
import { ContentPlanService } from "./ContentPlanService";
import { ContentTopicService } from "./ContentTopicService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async () => {},
      get: async () => ({ status: async () => ({ status: "running" }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 100,
}));
// Self-hosted, so the allowance and credit gates are no-ops.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
  usesBetterAuthServer: async () => false,
}));
// No model is called; the modules only have to load.
vi.mock("ai", () => ({
  generateText: vi.fn(),
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

const { db } = testDb;
const { exec, actions, action, syncAt, userSets } =
  growthActionTestSupport(testDb);

const projectId = "project";
const actor = { kind: "user", userId: "user", label: null } as const;
const customer = {
  organizationId: "organization",
  projectId,
  userId: "user",
  userEmail: "user@example.com",
};
const PAGE = "https://openseo.so/live";
const PAGE_KEY = actionKeyOptimize("openseo.so/live", "");

/** An active topic; `page` makes it an optimize topic for that page. */
async function topic(id: string, page?: string) {
  await db.insert(contentTopics).values({
    id,
    projectId,
    name: id,
    origin: "user",
    recommendation: page ? "optimize" : "new_page",
    reasonKey: "not_scored",
    targetUrl: page ?? null,
    targetUrlKey: page ? "openseo.so/live" : null,
    score: 50,
    createdAt: day(1),
    updatedAt: day(1),
  });
}

const accept = (...topicIds: string[]) =>
  ContentPlanService.accept({ projectId, topicIds, actor });
const getPlan = () => ContentPlanService.getPlan({ projectId });
const topicRow = async (id: string) =>
  (await db.select().from(contentTopics).where(eq(contentTopics.id, id)))[0];

/** A proposed optimize action on PAGE, found by a content recommendation. */
async function seedPageAction() {
  await exec(`
    INSERT INTO ai_trackers (id, project_id, created_at) VALUES ('tracker', 'project', 'x');
    INSERT INTO ai_prompts (id, tracker_id, topic, text, created_at)
      VALUES ('prompt', 'tracker', 'Tools', 'Which SEO tools?', 'x');
    INSERT INTO content_items (id, project_id, prompt_id, origin, title, status,
      publication_url, author_id, created_at, updated_at)
      VALUES ('live', 'project', 'prompt', 'prompt', 'live', 'published', '${PAGE}',
      'user', '${day(1)}', '${day(1)}');
    INSERT INTO content_recommendations (id, project_id, type, prompt_id, content_item_id,
      reason_key, priority, source, dedupe_key, created_at, updated_at)
      VALUES ('optimize', 'project', 'optimize', 'prompt', 'live', 'no_content', 100,
      'visibility', 'optimize:live', '${day(1)}', '${day(1)}')`);
  await syncAt(2);
}

beforeEach(async () => {
  await testDb.seedProject();
  vi.setSystemTime(day(3));
});

it("gives every accepted topic one open action and spreads the due dates over the capacity", async () => {
  await ContentPlanService.setCapacity({ projectId, perMonth: 4 });
  const ids = ["a", "b", "c", "d", "e", "f"];
  for (const id of ids) await topic(id);

  await accept(...ids);

  const months = Object.values(
    countBy((await getPlan()).items, (item) => item.dueDate.slice(0, 7)),
  );
  expect(months).toEqual([4, 2]);
  const rows = await actions();
  expect(rows.map((row) => [row.dedupeKey, row.status])).toEqual(
    ids.map((id) => [actionKeyContentTopic(id), "open"]),
  );
  expect(
    (await Promise.all(ids.map(topicRow))).map((t) => t?.actionId),
  ).toEqual(rows.map((row) => row.id));
});

it("links an existing action once, however often it is accepted, and keeps its own target", async () => {
  await seedPageAction();
  await topic("page", PAGE);

  await accept("page");
  await accept("page");

  const [row] = await actions();
  expect(row).toMatchObject({ dedupeKey: PAGE_KEY, status: "open" });
  expect((await topicRow("page"))?.actionId).toBe(row.id);
  await syncAt(4);
  expect(await actions()).toHaveLength(1);
  const targets = await db.select().from(growthActionTargets);
  expect(targets.map((t) => t.url)).toContain(PAGE);
});

it("refuses a topic whose action belongs to another active topic, and changes nothing", async () => {
  await seedPageAction();
  await topic("first", PAGE);
  await topic("second", PAGE);
  await accept("first");
  const before = {
    topics: await db.select().from(contentTopics),
    actions: await db.select().from(growthActions),
    plan: await db.select().from(contentPlanItems),
  };

  await expect(accept("second")).rejects.toMatchObject({ code: "CONFLICT" });

  expect({
    topics: await db.select().from(contentTopics),
    actions: await db.select().from(growthActions),
    plan: await db.select().from(contentPlanItems),
  }).toEqual(before);
});

it("keeps the action across un-accept, so accepting again links the same one", async () => {
  await topic("a");
  await accept("a");
  const [{ id: actionId }] = await actions();
  const [item] = (await getPlan()).items;

  const result = await ContentPlanService.unaccept({
    projectId,
    ref: { planItemId: item.id },
  });
  await syncAt(4);

  expect(result).toEqual({ topicId: "a", actionId });
  expect(await getPlan()).toMatchObject({ items: [] });
  expect(await topicRow("a")).toMatchObject({ status: "active", actionId });
  expect((await action(actionKeyContentTopic("a"))).status).toBe("open");

  expect(await accept("a")).toEqual({ accepted: 1, linked: 1 });
  expect(await actions()).toHaveLength(1);
  expect((await topicRow("a"))?.actionId).toBe(actionId);
});

it("links the one action of a topic merged into the accepted topic instead of making a second", async () => {
  await topic("a");
  await topic("b");
  await accept("a");
  const [{ id: actionId }] = await actions();
  await ContentPlanService.unaccept({ projectId, ref: { topicId: "a" } });
  await ContentTopicService.updateTopic({
    projectId,
    action: { type: "merge", topicId: "a", intoTopicId: "b" },
  });

  expect(await accept("b")).toEqual({ accepted: 1, linked: 1 });

  expect(await actions()).toHaveLength(1);
  expect((await topicRow("b"))?.actionId).toBe(actionId);
  expect((await topicRow("a"))?.actionId).toBeNull();
});

it("shows a published article as published on the topic, plan item and action, and reopens when it goes back to draft", async () => {
  await topic("a");
  await accept("a");
  const [{ id: actionId }] = await actions();
  const { itemId } = await GrowthActionService.startActionContent({
    customer,
    actionId,
    actor,
  });
  const setStatus = (status: "published" | "draft") =>
    ContentService.updateStatus({
      customer,
      itemId,
      status,
      publicationUrl: "https://openseo.so/a",
    });

  await setStatus("published");
  await syncAt(4);

  const [item] = (await getPlan()).items;
  expect(item).toMatchObject({ status: "published", contentItemId: itemId });
  const { topics } = await ContentTopicService.getTopics({ projectId });
  expect(topics[0].plan?.status).toBe(item.status);
  const article = await ContentService.getItem({
    projectId,
    organizationId: "organization",
    itemId,
  });
  expect(article.title).toBe("a");
  expect(article.brief?.bodyMarkdown).toContain("None found.");
  const done = await action(actionKeyContentTopic("a"));
  expect(done).toMatchObject({ status: "done", stillDetected: false });
  // The publication adds an indexing action, but no second article action.
  expect((await actions()).map((a) => a.type)).toEqual(["content", "indexing"]);

  vi.setSystemTime(day(5));
  await setStatus("draft");
  await syncAt(6);

  expect((await action(actionKeyContentTopic("a"))).status).toBe("open");
  expect((await getPlan()).items[0].status).toBe("writing");
});

it("reports missing impressions with the reason, not 0, when Search Console is not connected", async () => {
  await seedPageAction();
  await topic("a");
  await accept("a");

  expect(
    await ContentPlanService.getOverview({
      projectId,
      from: "2026-01-01",
      to: day(3).slice(0, 10),
    }),
  ).toMatchObject({
    impressions: null,
    impressionsReason: "not_connected",
    bestPages: [],
    planResults: { planned: 1, published: 0 },
  });
});

it("keeps a date the user set when the capacity changes", async () => {
  await topic("a");
  await topic("b");
  await accept("a", "b");
  const [moved] = (await getPlan()).items;

  await ContentPlanService.updateItem({
    projectId,
    organizationId: "organization",
    ref: { planItemId: moved.id },
    dueDate: "2027-01-15",
  });
  await ContentPlanService.setCapacity({ projectId, perMonth: 1 });

  const items = (await getPlan()).items;
  expect(items.find((i) => i.id === moved.id)).toMatchObject({
    dueDate: "2027-01-15",
    placedBy: "user",
  });
});

it("keeps the decision a person made on an action through a sync", async () => {
  await seedPageAction();
  await userSets(PAGE_KEY, "dismissed", 3);
  await topic("page", PAGE);
  await topic("a");

  await accept("page");
  await accept("a");
  await userSets(actionKeyContentTopic("a"), "done", 3);
  await db
    .update(contentTopics)
    .set({ updatedAt: day(4) })
    .where(eq(contentTopics.id, "a"));
  await syncAt(5);

  expect((await action(PAGE_KEY)).status).toBe("dismissed");
  expect(
    (await getPlan()).items.find((i) => i.topicId === "page")?.status,
  ).toBe("dropped");
  expect(await action(actionKeyContentTopic("a"))).toMatchObject({
    status: "done",
    stillDetected: false,
  });
});
