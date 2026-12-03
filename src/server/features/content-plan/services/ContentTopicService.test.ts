import type { WorkflowStep } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { chunk } from "remeda";
import { beforeEach, expect, it, vi } from "vitest";
import {
  contentKeywordPages,
  contentKeywordSources,
  contentPlanItems,
  contentTopicKeywords,
  contentTopics,
  gscConnections,
  growthActions,
  savedKeywords,
} from "@/db/schema";
import type { runBatch } from "@/db/runBatch";
import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { seedFanOutAnswers } from "@/server/features/ai-visibility/services/aiFanOutTestSupport";
import { growthActionTestSupport } from "@/server/features/growth-actions/services/growthActionTestSupport";
import type { GscSearchAnalyticsRequest } from "@/server/lib/gscClient";
import type { ContentTopicAction } from "@/types/schemas/contentPlan";
import { ContentTopicService } from "./ContentTopicService";
import { runTopicBuildJob } from "./topicBuildJob";

type Job = Parameters<typeof runTopicBuildJob>[0];

// `queue` holds the started jobs until a test runs them, `batches` the
// statement count of every batch the repositories ran.
const h = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    queue: new Array<Job>(),
    batches: new Array<number>(),
    search: new Array<[query: string, path: string]>(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    AUTH_MODE: "local_noauth",
    DATABASE_PROVIDER: "d1",
    DATAFORSEO_API_KEY: "",
    OPENROUTER_API_KEY: "",
    GROWTH_JOB_WORKFLOW: {
      create: async ({ params }: { params: Job }) => void h.queue.push(params),
      get: async () => ({ status: async () => ({ status: "running" }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: h.testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: ((statements) =>
    h.testDb.runBatch((tx) => {
      const built = statements(tx);
      h.batches.push(built.length);
      return built;
    })) satisfies typeof runBatch,
  DB_BATCH_SIZE: 100,
}));
vi.mock("@/server/lib/gscClient", () => ({
  createGscClient: () => ({
    querySearchAnalytics: async (
      _siteUrl: string,
      { dimensions = [] }: GscSearchAnalyticsRequest,
    ) =>
      h.search.map(([query, page]) => ({
        keys: [query, `https://openseo.so${page}`].slice(0, dimensions.length),
        clicks: 1,
        impressions: 500,
        position: 8,
      })),
  }),
}));

const { db } = h.testDb;
const { audit, exec } = growthActionTestSupport(h.testDb);
const NOW = "2026-03-10T00:00:00.000Z";
const projectId = "project";
// The first 5 characters differ, so the rule grouping gives each its own topic.
const word = (i: number) => i.toString(36).padStart(5, "0");

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

/** Connects Search Console with these queries, each on its own page. */
async function seedSearch(...queries: string[]) {
  queries.forEach((query, i) => h.search.push([query, `/${i}`]));
  await db.insert(gscConnections).values({
    id: "connection",
    projectId,
    organizationId: "organization",
    siteUrl: "sc-domain:openseo.so",
    connectedByUserId: "person",
  });
}

const startBuild = () =>
  ContentTopicService.startBuild({
    customer: {
      organizationId: "organization",
      userId: "person",
      userEmail: "person@openseo.so",
      projectId,
    },
    maxCostUsd: 100,
  });

async function build() {
  await startBuild();
  for (const job of h.queue.splice(0)) await runTopicBuildJob(job, step);
}

const update = (action: ContentTopicAction) =>
  ContentTopicService.updateTopic({ projectId, action });
const refresh = () =>
  ContentTopicService.refreshSearchData({ projectId, days: 28 });

const topicRows = () =>
  db.select().from(contentTopics).orderBy(asc(contentTopics.id));
const keywordRows = () =>
  db.select().from(contentTopicKeywords).orderBy(asc(contentTopicKeywords.id));
const idOf = async (name: string) =>
  (await topicRows()).find((t) => t.name === name)?.id ?? "";
const keywordId = async (keyword: string) =>
  (await keywordRows()).find((k) => k.keyword === keyword)?.id ?? "";

/** Gives the topic named `name` an action and returns the action's id. */
async function addAction(name: string) {
  const id = `action-${name}`;
  await db.insert(growthActions).values({
    id,
    projectId,
    dedupeKey: id,
    type: "content",
    origin: "user",
    status: "open",
    title: name,
    theme: name,
    reason: name,
    steps: "",
    opportunity: "low",
    effort: "small",
    lastEventId: "event",
    createdAt: NOW,
    updatedAt: NOW,
  });
  await db
    .update(contentTopics)
    .set({ actionId: id })
    .where(eq(contentTopics.name, name));
  return id;
}

beforeEach(async () => {
  vi.setSystemTime(NOW);
  await h.testDb.seedProject();
  h.queue.length = 0;
  h.batches.length = 0;
  h.search.length = 0;
});

it("merges a redirected page into the page it leads to, also as the topic's target", async () => {
  await seedSearch("alpha");
  h.search.push(["alpha", "/new"]);
  await audit("a1", 1, {});
  await exec(`INSERT INTO audit_pages (id, audit_id, url, redirect_url)
    VALUES ('page', 'a1', 'https://openseo.so/0', 'https://openseo.so/new')`);

  await build();

  const urlKey = "openseo.so/new";
  expect(await db.select().from(contentKeywordPages)).toMatchObject([
    {
      urlKey,
      url: "https://openseo.so/new",
      clicks: 2,
      impressions: 1000,
      position: 8,
    },
  ]);
  expect(await topicRows()).toMatchObject([{ targetUrlKey: urlKey }]);
});

it("interrupts a build whose workflow still reports running after 3 hours", async () => {
  await startBuild();
  const statusAfter = async (minutes: number) => {
    vi.setSystemTime(Date.parse(NOW) + minutes * 60_000);
    return (await ContentTopicService.getTopics({ projectId })).build?.status;
  };

  expect(await statusAfter(179)).toBe("queued");
  expect(await statusAfter(181)).toBe("interrupted");
});

it("merges into the target, which keeps the source's action link and every keyword", async () => {
  await seedSearch("alpha", "beta");
  await build();
  const actionId = await addAction("alpha");
  const [alpha, beta] = [await idOf("alpha"), await idOf("beta")];

  await update({ type: "merge", topicId: alpha, intoTopicId: beta });

  const topics = Object.fromEntries((await topicRows()).map((t) => [t.id, t]));
  expect(topics[alpha]).toMatchObject({
    status: "merged",
    mergedIntoTopicId: beta,
    actionId,
  });
  expect(topics[beta]).toMatchObject({ actionId: null, editedByUser: true });
  const keywords = await keywordRows();
  expect(keywords.map((k) => [k.topicId, k.placement])).toEqual([
    [beta, "rule"],
    [beta, "rule"],
  ]);
  expect(keywords.filter((k) => k.isMain)).toHaveLength(1);
});

it("asks which action a merge keeps when both topics have one, and swaps them for the source's", async () => {
  await seedSearch("alpha", "beta");
  await build();
  const [sourceAction, targetAction] = [
    await addAction("alpha"),
    await addAction("beta"),
  ];
  const [topicId, intoTopicId] = [await idOf("alpha"), await idOf("beta")];
  const before = await topicRows();

  await expect(
    update({ type: "merge", topicId, intoTopicId }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    update({ type: "merge", topicId, intoTopicId, keepActionId: "other" }),
  ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  expect(await topicRows()).toEqual(before);

  await update({
    type: "merge",
    topicId,
    intoTopicId,
    keepActionId: sourceAction,
  });

  const actions = Object.fromEntries(
    (await topicRows()).map((t) => [t.id, t.actionId]),
  );
  expect(actions).toEqual({
    [topicId]: targetAction,
    [intoTopicId]: sourceAction,
  });
});

it("merges an accepted topic only into another accepted one, and drops its plan item", async () => {
  await seedSearch("alpha", "beta", "gamma");
  await build();
  const [alpha, beta, gamma] = [
    await idOf("alpha"),
    await idOf("beta"),
    await idOf("gamma"),
  ];
  await addAction("alpha");
  await addAction("beta");
  await ContentPlanRepository.acceptTopics(
    projectId,
    [
      { topicId: alpha, actionId: "action-alpha" },
      { topicId: beta, actionId: "action-beta" },
    ],
    "2026-03-10",
    NOW,
  );
  expect(await db.select().from(contentPlanItems)).toHaveLength(2);

  await expect(
    update({ type: "merge", topicId: alpha, intoTopicId: gamma }),
  ).rejects.toMatchObject({ code: "CONFLICT" });

  await update({
    type: "merge",
    topicId: alpha,
    intoTopicId: beta,
    keepActionId: "action-beta",
  });
  expect(
    (await db.select().from(contentPlanItems)).map((i) => i.topicId),
  ).toEqual([beta]);
});

it("keeps every decision through a Search Console refresh and the next build", async () => {
  await seedSearch(
    "pins",
    "rejects",
    "edits",
    "merges",
    "host",
    "splitter",
    "aside",
    "vanish",
  );
  await build();
  await update({ type: "pin", topicId: await idOf("pins") });
  await update({ type: "reject", topicId: await idOf("rejects") });
  await update({
    type: "rename",
    topicId: await idOf("edits"),
    name: "renamed",
  });
  await update({
    type: "merge",
    topicId: await idOf("merges"),
    intoTopicId: await idOf("host"),
  });
  await update({
    type: "split",
    keywordIds: [await keywordId("splitter")],
    name: "split off",
  });
  await update({
    type: "moveKeywords",
    keywordIds: [await keywordId("aside")],
    topicId: null,
  });
  const decisions = async () => ({
    topics: (await topicRows()).map(
      ({ id, name, status, pinned, editedByUser, mergedIntoTopicId }) => ({
        id,
        name,
        status,
        pinned,
        editedByUser,
        mergedIntoTopicId,
      }),
    ),
    keywords: (await keywordRows()).map(
      ({ id, topicId, placement, setAsideReason }) => ({
        id,
        topicId,
        placement,
        setAsideReason,
      }),
    ),
  });
  const before = await decisions();

  // One query vanished and a new one appeared.
  h.search.splice(
    0,
    h.search.length,
    ...h.search.filter(([query]) => query !== "vanish"),
    ["newcomer", "/new"],
  );
  expect(await refresh()).toEqual({ refreshed: true });

  expect(await decisions()).toEqual(before);
  const vanish = (await keywordRows()).find((k) => k.keyword === "vanish");
  expect(vanish).toMatchObject({ searchClicks: null, searchFrom: null });
  expect(await keywordId("newcomer")).toBe("");

  await build();
  const after = await decisions();
  expect(after.topics).toEqual(expect.arrayContaining(before.topics));
  expect(after.keywords).toEqual(expect.arrayContaining(before.keywords));
  expect(await keywordId("newcomer")).not.toBe("");
});

it("keeps a query added from fan-out in its topic through a build, which collects the other queries", async () => {
  await seedFanOutAnswers([{ engine: "chatgpt", queries: ["alpha", "beta"] }]);
  const { topicId } = await ContentTopicService.addFanOutQuery({
    projectId,
    query: "alpha",
  });

  await build();

  const keywords = await keywordRows();
  expect(keywords.find((k) => k.keyword === "alpha")).toMatchObject({
    topicId,
    placement: "user",
  });
  expect(keywords).toHaveLength(2);
  expect((await topicRows()).find((t) => t.id === topicId)).toMatchObject({
    origin: "fan_out",
  });
  const sources = await db.select().from(contentKeywordSources);
  expect(sources.map((s) => s.source)).toEqual(["fan_out", "fan_out"]);
});

it("writes 1,000 Search Console queries and 200 saved keywords within D1's limits", async () => {
  await seedSearch(...Array.from({ length: 1000 }, (_, i) => word(i)));
  const saved = Array.from({ length: 200 }, (_, i) => ({
    id: `saved-${i}`,
    projectId,
    keyword: word(1000 + i),
  }));
  for (const rows of chunk(saved, 20))
    await db.insert(savedKeywords).values(rows);
  await build();

  expect(Math.max(...h.batches)).toBeLessThanOrEqual(100);
  const keywords = await keywordRows();
  expect(keywords).toHaveLength(1200);
  expect(keywords.every((k) => k.topicId)).toBe(true);
  const searched = keywords.filter((k) => k.searchFrom);
  expect(searched).toHaveLength(1000);
  expect(
    searched.every((k) => k.searchClicks === 1 && k.searchImpressions === 500),
  ).toBe(true);
  expect(await db.select().from(contentKeywordPages)).toHaveLength(1000);
}, 30_000);
