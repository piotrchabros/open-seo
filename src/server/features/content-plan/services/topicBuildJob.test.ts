import type { WorkflowStep } from "cloudflare:workers";
import type * as Ai from "ai";
import { eq, ne } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import {
  contentTopicBuilds,
  contentTopicKeywords,
  contentTopics,
  gscConnections,
  projectCompetitors,
  savedKeywords,
} from "@/db/schema";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { AppError } from "@/server/lib/errors";
import type { GscSearchAnalyticsRequest } from "@/server/lib/gscClient";
import { ContentTopicService } from "./ContentTopicService";
import { runTopicBuildJob } from "./topicBuildJob";
import { GROUPING_CALL_MAX_USD } from "./topicModelGrouping";

type Job = Parameters<typeof runTopicBuildJob>[0];
type ModelCall = {
  onStepFinish: (step: { providerMetadata: unknown }) => Promise<void>;
};

// `queue` holds the started jobs until a test runs them, `paid` every paid call
// in order. The rest is what the providers answer.
const h = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    queue: new Array<Job>(),
    paid: new Array<string>(),
    search: new Array<[query: string, path: string]>(),
    /** A keyword without an entry is left out of the answer. */
    volumes: new Map<string, number | null>(),
    ranked: vi.fn<(domain: string) => string[]>(),
    model: vi.fn<(call: ModelCall) => Promise<{ output: unknown }>>(),
    workflowStatus: vi.fn<() => string>(),
    keys: { DATAFORSEO_API_KEY: "key", OPENROUTER_API_KEY: "" },
  };
});
vi.mock("cloudflare:workers", () => ({
  env: Object.assign(h.keys, {
    AUTH_MODE: "local_noauth",
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async ({ params }: { params: Job }) => void h.queue.push(params),
      get: async () => ({
        status: async () => ({ status: h.workflowStatus() }),
      }),
    },
  }),
}));
vi.mock("@/db", () => ({
  db: h.testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: h.testDb.runBatch,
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
vi.mock("@/server/lib/dataforseo/client", () => ({
  createDataforseoClient: () => ({
    domain: {
      rankedKeywords: async ({ target }: { target: string }) => {
        h.paid.push(target);
        const items = h.ranked(target).map((keyword) => ({
          keyword_data: { keyword, keyword_info: { search_volume: 400 } },
        }));
        return { items, totalCount: items.length };
      },
    },
    labs: {
      keywordOverview: async () => {
        h.paid.push("metrics");
        return [...h.volumes].map(([keyword, search_volume]) => ({
          keyword,
          keyword_info: { search_volume },
        }));
      },
    },
  }),
}));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  generateText: h.model,
}));

const { db } = h.testDb;
const NOW = "2026-03-10T00:00:00.000Z";

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

/** Connects Search Console with these queries, each on its own page. */
async function seedSearch(...queries: string[]) {
  queries.forEach((query, i) => h.search.push([query, `/${i}`]));
  await db.insert(gscConnections).values({
    id: "connection",
    projectId: "project",
    organizationId: "organization",
    siteUrl: "sc-domain:openseo.so",
    connectedByUserId: "person",
  });
}

async function seedCompetitors(...domains: string[]) {
  for (const domain of domains)
    await db
      .insert(projectCompetitors)
      .values({ id: domain, projectId: "project", domain, updatedBy: "user" });
}

const customer = {
  organizationId: "organization",
  userId: "person",
  userEmail: "person@openseo.so",
  projectId: "project",
};
const start = () =>
  ContentTopicService.startBuild({ customer, maxCostUsd: 100 });

async function runQueuedJobs() {
  for (const job of h.queue.splice(0)) await runTopicBuildJob(job, step);
}

const getTopics = () =>
  ContentTopicService.getTopics({ projectId: "project", sort: "name" });

async function build() {
  await start();
  await runQueuedJobs();
  return getTopics();
}

const volumeByTopic = async () =>
  Object.fromEntries((await getTopics()).topics.map((t) => [t.name, t.volume]));

async function places() {
  const rows = await db.select().from(contentTopicKeywords);
  return Object.fromEntries(
    rows.map(({ keyword, topicId, isMain }) => [keyword, { topicId, isMain }]),
  );
}

const modelAnswers = (costUsd: number, answer: () => unknown) =>
  h.model.mockImplementation(async ({ onStepFinish }) => {
    h.paid.push("model");
    const openrouter = { usage: { cost: costUsd } };
    await onStepFinish({ providerMetadata: { openrouter } });
    return { output: await answer() };
  });

beforeEach(async () => {
  vi.setSystemTime(NOW);
  await h.testDb.seedProject();
  h.queue.length = 0;
  h.paid.length = 0;
  h.search.length = 0;
  h.volumes.clear();
  h.keys.DATAFORSEO_API_KEY = "key";
  h.keys.OPENROUTER_API_KEY = "";
  h.workflowStatus.mockReturnValue("running");
  h.ranked.mockReturnValue([]);
  modelAnswers(0.01, () => ({ topics: [], offOfferIds: [] }));
});

const market = { locationCode: 2840, languageCode: "en" };
const ranked = { target: "alpha.io", limit: 200, ...market };
const metrics = { keywords: ["running shoes"], ...market };
const RANKED_USD = dataforseoPricing.domain.rankedKeywords(ranked);
const METRICS_USD = dataforseoPricing.labs.keywordOverview(metrics);
const DATA_USD = 2 * RANKED_USD + METRICS_USD;
const MODEL_USD = GROUPING_CALL_MAX_USD ?? 0;
// What seedEveryPaidStep buys in order, and the volumes after each purchase.
const PAID_STEPS = ["alpha.io", "beta.io", "metrics", "model"];
const AFTER_ALPHA = { "running shoes": null, "trail shoes": 400 };
const AFTER_BETA = { ...AFTER_ALPHA, "rain shoes": 400 };
const AFTER_METRICS = { ...AFTER_BETA, "running shoes": 900 };

/** A project whose build reaches every one of PAID_STEPS. */
async function seedEveryPaidStep() {
  await seedSearch("running shoes");
  await seedCompetitors("alpha.io", "beta.io");
  h.volumes.set("running shoes", 900);
  h.keys.OPENROUTER_API_KEY = "key";
  // 200 rows cost all that the step may cost; they repeat one keyword.
  h.ranked.mockImplementation((domain) =>
    Array<string>(200).fill(
      domain === "alpha.io" ? "trail shoes" : "rain shoes",
    ),
  );
}

it.each([
  ["beta.io", 2 * RANKED_USD - 1e-6, 1, AFTER_ALPHA, RANKED_USD],
  ["metrics", DATA_USD - 1e-6, 2, AFTER_BETA, 2 * RANKED_USD],
  ["model", DATA_USD + MODEL_USD - 1e-6, 3, AFTER_METRICS, DATA_USD],
  ["nothing", DATA_USD + MODEL_USD, 4, AFTER_METRICS, DATA_USD + 0.01],
])(
  "refuses %s at a cap of $%d and keeps the earlier results",
  async (_refused, capUsd, paidSteps, kept, spent) => {
    await seedEveryPaidStep();
    await start();
    await db.update(contentTopicBuilds).set({ capUsd });
    await runQueuedJobs();

    expect(h.paid).toEqual(PAID_STEPS.slice(0, paidSteps));
    expect(await volumeByTopic()).toEqual(kept);
    const { build: result } = await getTopics();
    expect(result?.partialReason).toBe(paidSteps < 4 ? "cap_reached" : null);
    expect(result?.status).toBe(paidSteps < 4 ? "partial" : "completed");
    expect(result?.actualCostUsd).toBeCloseTo(spent, 6);
  },
);

// Only exhausted credits stop the later paid steps.
it.each([
  ["credits", new AppError("INSUFFICIENT_CREDITS"), 2, null],
  ["source_failed", new Error("provider down"), 4, 900],
])(
  "ends partial with %s after a failed purchase",
  async (partialReason, error, paidSteps, volume) => {
    await seedEveryPaidStep();
    h.ranked.mockImplementation((domain) => {
      if (domain === "beta.io") throw error;
      return ["trail shoes"];
    });

    const { build: result } = await build();
    expect(result).toMatchObject({ status: "partial", partialReason });
    expect(h.paid).toEqual(PAID_STEPS.slice(0, paidSteps));
    expect(await volumeByTopic()).toEqual({
      ...AFTER_ALPHA,
      "running shoes": volume,
    });
  },
);

it("buys nothing again for 30 days, also after empty results and null volumes", async () => {
  await seedSearch("running shoes", "rain boots");
  await seedCompetitors("alpha.io");
  h.volumes.set("running shoes", 900);
  await build();
  expect(h.paid.splice(0)).toEqual(["alpha.io", "metrics"]);

  vi.setSystemTime("2026-03-10T00:01:00Z");
  const estimate = () => ContentTopicService.estimateBuild("project");
  expect(await estimate()).toMatchObject({ costUsd: 0, freshKeywords: 2 });
  expect((await build()).build).toMatchObject({
    status: "completed",
    actualCostUsd: 0,
  });
  expect(h.paid).toEqual([]);

  vi.setSystemTime("2026-04-10T00:00:00Z");
  expect(await estimate()).toMatchObject({
    competitors: ["alpha.io"],
    staleKeywords: 2,
  });
});

it("keeps a missing volume null, counts it, and gives every keyword a source and date", async () => {
  const all = ["running shoes", "shoes running", "rain boots", "openseo app"];
  await seedSearch(...all);
  await seedCompetitors("alpha.io");
  // The answer leaves out "shoes running".
  h.volumes.set("running shoes", 900).set("rain boots", null);
  h.ranked.mockReturnValue(["trail shoes"]);
  const { topics, setAside } = await build();

  expect(
    topics.map((t) => [t.name, t.volume, t.keywordsWithoutVolume]),
  ).toEqual([
    ["rain boots", null, 1],
    ["running shoes", 900, 1],
    ["trail shoes", 400, 0],
  ]);
  const details = await Promise.all(
    topics.map(({ id }) =>
      ContentTopicService.getTopic({ ...customer, topicId: id }),
    ),
  );
  const own = `search_console  ${NOW}`;
  const volume = `search_volume  ${NOW}`;
  expect(
    Object.fromEntries(
      [...details.flatMap((d) => d.keywords), ...setAside].map((k) => [
        k.keyword,
        k.sources.map((s) => `${s.source} ${s.detail} ${s.collectedAt}`),
      ]),
    ),
  ).toEqual({
    "running shoes": [own, volume],
    "shoes running": [own],
    "rain boots": [own],
    "openseo app": [own],
    "trail shoes": [`competitor alpha.io ${NOW}`, volume],
  });
});

const setTopic = (
  name: string,
  values: Partial<typeof contentTopics.$inferInsert>,
) => db.update(contentTopics).set(values).where(eq(contentTopics.name, name));

it("never changes a decided topic, and what joins it is not its main keyword", async () => {
  await seedSearch("pins", "rejects", "accepts", "edits", "merges", "joiner");
  await build();
  const before = await places();
  const { topicId } = before.pins;
  await setTopic("pins", { pinned: true });
  await setTopic("rejects", { status: "rejected" });
  await setTopic("accepts", { status: "accepted" });
  await setTopic("edits", { editedByUser: true });
  await setTopic("merges", { status: "merged" });
  const decided = () =>
    db.select().from(contentTopics).where(ne(contentTopics.name, "joiner"));
  const topics = await decided();

  // The main keyword of an open topic and a new one now rank with the pinned
  // topic's page, and every decided topic has a second page.
  vi.setSystemTime("2026-03-11T00:00:00Z");
  for (const [query] of h.search.splice(5)) h.search.push([query, "/0"]);
  h.search.push(["newcomer", "/0"]);
  for (const [query] of h.search.slice(0, 5)) h.search.push([query, "/other"]);
  await build();

  expect(await decided()).toEqual(topics);
  expect(await places()).toEqual({
    ...before,
    joiner: { topicId, isMain: false },
    newcomer: { topicId, isMain: false },
  });
});

it("a build leaves the keywords of a topic decided while the model groups", async () => {
  await seedSearch("rain boots", "running shoes");
  await build();
  const before = await places();
  h.keys.OPENROUTER_API_KEY = "key";
  const topic = { topicId: null, name: "footwear", keywordIds: ["k1", "k2"] };
  modelAnswers(0.01, async () => {
    await setTopic("rain boots", { status: "accepted" });
    return { topics: [topic], offOfferIds: [] };
  });
  const { topics } = await build();

  const after = await places();
  expect(after["rain boots"]).toEqual(before["rain boots"]);
  const footwear = topics.find((t) => t.name === "footwear");
  expect(after["running shoes"].topicId).toBe(footwear?.id);
});

it("keeps a user-placed keyword and the keywords of the topic it was moved to", async () => {
  await seedSearch("loafers", "clogs");
  await build();
  const { topicId } = (await places()).loafers;
  await db
    .update(contentTopicKeywords)
    .set({ topicId, placement: "user", isMain: false })
    .where(eq(contentTopicKeywords.keyword, "clogs"));
  vi.setSystemTime("2026-03-11T00:00:00Z");
  await build();

  const { clogs, loafers } = await places();
  expect(clogs.topicId).toBe(topicId);
  expect(loafers.topicId).toBe(topicId);
});

const SAVED = { id: "saved", projectId: "project", keyword: "running shoes" };

it.each([
  ["search_console", "", () => seedSearch("running shoes")],
  ["competitor", "key", () => seedCompetitors("alpha.io")],
  ["saved", "", () => db.insert(savedKeywords).values(SAVED)],
])("builds topics from %s alone", async (source, key, seed) => {
  h.keys.DATAFORSEO_API_KEY = key;
  h.ranked.mockReturnValue(["running shoes"]);
  await seed();
  const { topics, build: result } = await build();

  expect(result?.status).toBe("completed");
  expect(topics.map((t) => [t.name, t.sources[0].source])).toEqual([
    ["running shoes", source],
  ]);
});

it("drops ids the model invents and groups what it leaves out by rule", async () => {
  await seedSearch("rain boots", "running shoes");
  h.keys.OPENROUTER_API_KEY = "key";
  // Ids follow the alphabet: k1 is "rain boots".
  modelAnswers(0.01, () => ({
    topics: [{ topicId: "t9", name: "wet days", keywordIds: ["k1", "k99"] }],
    offOfferIds: ["k98"],
  }));
  const { topics, setAside, build: result } = await build();

  expect(result?.status).toBe("completed");
  expect(setAside).toEqual([]);
  expect(topics.map((t) => [t.name, t.mainKeyword, t.keywordCount])).toEqual([
    ["running shoes", "running shoes", 1],
    ["wet days", "rain boots", 1],
  ]);
});

it("groups by rule and records the cost when the model call fails", async () => {
  await seedSearch("rain boots", "running shoes");
  h.keys.DATAFORSEO_API_KEY = "";
  h.keys.OPENROUTER_API_KEY = "key";
  modelAnswers(0.02, () => {
    throw new Error("no valid output");
  });
  const { topics, build: result } = await build();

  expect(result).toMatchObject({
    status: "partial",
    partialReason: "model_failed",
    actualCostUsd: 0.02,
  });
  expect(topics.map((t) => t.name)).toEqual(["rain boots", "running shoes"]);
});

it("allows one live build and takes over a dead one, which then buys nothing", async () => {
  await seedCompetitors("alpha.io");
  const { buildId } = await start();
  vi.setSystemTime("2026-03-10T00:02:00Z");
  await expect(start()).rejects.toMatchObject({ code: "CONFLICT" });

  h.workflowStatus.mockReturnValue("errored");
  expect((await getTopics()).build).toMatchObject({
    id: buildId,
    status: "interrupted",
  });
  await runQueuedJobs();
  expect(h.paid).toEqual([]);

  expect((await build()).build?.status).toBe("completed");
  expect(h.paid).toEqual(["alpha.io"]);
});
