import type { WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import {
  aiPrompts,
  contentItems,
  contentRecommendations,
  growthActionBaselines,
  growthActionMeasurements,
  growthJobs,
  gscConnections,
} from "@/db/schema";
import type {
  GscSearchAnalyticsRequest,
  GscSearchAnalyticsRow,
} from "@/server/lib/gscClient";
import { GscApiError, GscTokenError } from "@/server/lib/gscErrors";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import type {
  GrowthActionCreate,
  UserActionStatus,
} from "@/types/schemas/growthActions";
import { GrowthActionService } from "./GrowthActionService";
import { day, growthActionTestSupport } from "./growthActionTestSupport";
import { startDueImpactCaptures } from "./impactCapture";
import { runImpactCaptureJob } from "./impactCaptureJob";

// `queue` holds the started jobs until a test runs them.
const { testDb, runBatch, queue, querySearch } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  const started: GrowthJobPayload[] = [];
  const created = await createTestDb();
  return {
    testDb: created,
    runBatch: vi.fn<typeof created.runBatch>(),
    queue: started,
    querySearch:
      vi.fn<
        (
          siteUrl: string,
          request: GscSearchAnalyticsRequest,
        ) => Promise<GscSearchAnalyticsRow[]>
      >(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async ({ params }: { params: GrowthJobPayload }) => {
        queue.push(params);
      },
      get: async () => ({ status: async () => ({ status: "running" }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch, DB_BATCH_SIZE: 50 }));
vi.mock("@/server/lib/gscClient", () => ({
  createGscClient: () => ({ querySearchAnalytics: querySearch }),
}));

const { db } = testDb;
const support = growthActionTestSupport(testDb);
const { actions, moves, syncAt, userSets } = support;
const { seedPrompt, seedWrite, seedAnswers, seedRankChecks } = support;

const PAGE = { kind: "page", url: "https://openseo.so/pricing" } as const;
const PROMPT = { kind: "prompt", promptId: "prompt" } as const;

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

/** A person's action about these targets, ready to be completed. */
async function create(targets: GrowthActionCreate["targets"]) {
  const { actionId } = await GrowthActionService.createAction({
    projectId: "project",
    organizationId: "organization",
    actor: { kind: "user", userId: "person", label: null },
    type: "other",
    title: "Action",
    opportunity: "high",
    effort: "small",
    targets,
  });
  return actionId;
}

/** What a person does at an instant. */
async function change(at: string, to: UserActionStatus, actionId: string) {
  vi.setSystemTime(at);
  const result = await GrowthActionService.changeStatus({
    projectId: "project",
    actionIds: [actionId],
    to,
    actor: { kind: "user", userId: "person", label: null },
  });
  expect(result).toEqual({ changed: 1, skipped: [] });
}

async function runQueuedJobs() {
  for (const job of queue.splice(0)) await runImpactCaptureJob(job, step);
}

/** The daily maintenance and the jobs it starts; returns their number. */
async function dailyRun(n: number) {
  vi.setSystemTime(day(n));
  queue.length = 0;
  await startDueImpactCaptures();
  const jobs = queue.length;
  await runQueuedJobs();
  return jobs;
}

const baselineOf = async (actionId: string) =>
  (await GrowthActionService.getAction({ projectId: "project", actionId }))
    .baseline;

/** Before-value and sample per metric and checkpoint, such as `gsc_clicks:2`. */
async function valuesOf(actionId: string) {
  const values = (await baselineOf(actionId))?.values ?? [];
  return Object.fromEntries(
    values.map((v) => [
      `${v.metric}:${v.weeks}`,
      [v.beforeValue, v.beforeSample],
    ]),
  );
}

const connect = () =>
  db
    .insert(gscConnections)
    .values({
      id: "connection",
      projectId: "project",
      organizationId: "organization",
      siteUrl: "sc-domain:openseo.so",
      connectedByUserId: "person",
    })
    .onConflictDoNothing();

const searchRow = (
  url: string,
  clicks: number,
  impressions: number,
  position: number,
): GscSearchAnalyticsRow => ({
  keys: [url],
  clicks,
  impressions,
  ctr: 0,
  position,
});

beforeEach(async () => {
  vi.setSystemTime(day(1));
  queue.length = 0;
  runBatch.mockImplementation(testDb.runBatch);
  querySearch.mockResolvedValue([]);
  await testDb.seedProject();
});

it("measures a prompt and a keyword over the 2, 4 and 8 weeks up to the completion day", async () => {
  await seedPrompt();
  // Day 7 is the first day of the two weeks that end on day 20.
  await seedAnswers(6, [{ mentioned: true, cited: false }]);
  await seedAnswers(7, [{ mentioned: false, cited: true }]);
  await seedAnswers(20, [
    { mentioned: true, cited: true },
    { mentioned: false, cited: false },
  ]);
  await seedRankChecks([
    [6, 20, 12],
    [7, 9, 4],
    [19, null, null],
    [20, 7, null],
  ]);
  // A competitor's tracker says nothing about the project's own rank.
  await seedRankChecks([[20, 1, 1]], "rival.com");
  const id = await create([PROMPT, { kind: "keyword", keyword: "SEO Tools" }]);

  await change(day(20), "done", id);

  expect(await valuesOf(id)).toEqual({
    "ai_visibility:2": [33.3, 3],
    "ai_visibility:4": [50, 4],
    "ai_visibility:8": [50, 4],
    "ai_citation_rate:2": [66.7, 3],
    "ai_citation_rate:4": [50, 4],
    "ai_citation_rate:8": [50, 4],
    "rank_position:2": [5.5, 3],
    "rank_position:4": [7.7, 4],
    "rank_position:8": [7.7, 4],
  });
});

it("stores null, not 0, for every metric without data", async () => {
  await seedPrompt();
  await connect();
  const id = await create([
    PROMPT,
    PAGE,
    { kind: "keyword", keyword: "untracked" },
  ]);

  await change(day(20), "done", id);
  await runQueuedJobs();

  const values = Object.values(await valuesOf(id));
  expect(values).toHaveLength(18);
  expect(new Set(values.map(String))).toEqual(new Set([String([null, 0])]));
});

it("completes an action whose capture fails, and the daily run repairs it", async () => {
  await seedPrompt();
  const id = await create([PROMPT]);
  runBatch
    .mockImplementationOnce(testDb.runBatch)
    .mockRejectedValueOnce(new Error("database is busy"));

  await change(day(20), "done", id);
  expect(await baselineOf(id)).toBeNull();

  expect(await dailyRun(21)).toBe(1);
  expect(await baselineOf(id)).toMatchObject({ doneAt: day(20) });
  expect(await dailyRun(22)).toBe(0);
});

it("gives an automatic completion a baseline too", async () => {
  await seedWrite();
  await syncAt(2);
  const [{ id, dedupeKey }] = await actions();
  await userSets(dedupeKey, "open", 3);
  await db.insert(contentItems).values({
    id: "article",
    projectId: "project",
    promptId: "prompt",
    origin: "prompt",
    title: "Article",
    status: "published",
    authorId: "person",
    createdAt: day(4),
    updatedAt: day(4),
  });
  await db
    .update(contentRecommendations)
    .set({ status: "done", updatedAt: day(4) });

  await syncAt(5);

  expect(await moves(dedupeKey)).toEqual(["done:resolved_automatically"]);
  const baseline = await baselineOf(id);
  expect(baseline?.doneAt).toBe(day(5));
  expect(baseline?.values).not.toEqual([]);
});

it("keeps search values provisional until the completion day is 3 days old", async () => {
  await connect();
  let clicks = 1;
  querySearch.mockImplementation(async (_siteUrl, request) =>
    request.startDate === "2026-03-07" && request.endDate === "2026-03-20"
      ? [
          searchRow("https://www.openseo.so/pricing/", clicks, 100, 2),
          searchRow("https://openseo.so/pricing", 3, 300, 6),
          searchRow("https://openseo.so/", 50, 900, 1),
        ]
      : [],
  );
  const id = await create([PAGE]);

  await change(day(20), "done", id);
  await runQueuedJobs();
  expect(await valuesOf(id)).toMatchObject({
    "gsc_clicks:2": [4, 400],
    "gsc_impressions:2": [400, 400],
    "gsc_position:2": [5, 400],
    "gsc_clicks:4": [null, 0],
  });

  clicks = 2;
  expect(await dailyRun(22)).toBe(1);
  expect((await baselineOf(id))?.searchFinalizedAt).toBeNull();

  clicks = 7;
  expect(await dailyRun(23)).toBe(1);
  expect((await baselineOf(id))?.searchFinalizedAt).toBe(day(23));
  expect(await valuesOf(id)).toMatchObject({ "gsc_clicks:2": [10, 400] });

  expect(await dailyRun(24)).toBe(0);
});

it.each([
  // Without a connection there is nothing to fetch, so no daily job starts.
  { name: "is not connected", error: null, reason: "not_connected", jobs: 0 },
  {
    name: "lost its grant",
    error: new GscTokenError("revoked"),
    reason: "not_connected",
    jobs: 1,
  },
  {
    name: "is down",
    error: new GscApiError(503, "unavailable"),
    reason: null,
    jobs: 1,
  },
])(
  "completes while Search Console $name, and fetches the values once it answers",
  async ({ error, reason, jobs }) => {
    if (error) {
      await connect();
      querySearch.mockRejectedValue(error);
    }
    const id = await create([PAGE]);
    const reasons = async () => {
      const rows = await db.select().from(growthActionMeasurements);
      expect(rows).toHaveLength(9);
      return [...new Set(rows.map((row) => `${row.status}:${row.reason}`))];
    };

    await change(day(20), "done", id);
    await runQueuedJobs();
    expect(await dailyRun(23)).toBe(jobs);

    expect(await reasons()).toEqual([`pending:${reason}`]);
    expect((await baselineOf(id))?.searchFinalizedAt).toBeNull();
    expect((await valuesOf(id))["gsc_clicks:2"]).toEqual([null, null]);

    await connect();
    querySearch.mockResolvedValue([searchRow(PAGE.url, 5, 50, 3)]);
    expect(await dailyRun(24)).toBe(1);

    expect(await reasons()).toEqual(["pending:null"]);
    expect((await baselineOf(id))?.searchFinalizedAt).toBe(day(24));
    expect((await valuesOf(id))["gsc_clicks:2"]).toEqual([5, 50]);
  },
);

it("supersedes the old baseline when an action is completed again", async () => {
  await seedPrompt();
  const id = await create([PROMPT]);

  await change(day(10), "done", id);
  await change(day(12), "open", id);
  await change(day(14), "done", id);

  const rows = await db
    .select({
      doneAt: growthActionBaselines.doneAt,
      supersededAt: growthActionBaselines.supersededAt,
      status: growthActionMeasurements.status,
      reason: growthActionMeasurements.reason,
    })
    .from(growthActionBaselines)
    .innerJoin(
      growthActionMeasurements,
      eq(growthActionMeasurements.baselineId, growthActionBaselines.id),
    )
    .orderBy(growthActionBaselines.doneAt);
  expect(rows).toEqual([
    ...Array.from({ length: 6 }, () => ({
      doneAt: day(10),
      supersededAt: day(14),
      status: "not_enough_data",
      reason: "reopened",
    })),
    ...Array.from({ length: 6 }, () => ({
      doneAt: day(14),
      supersededAt: null,
      status: "pending",
      reason: null,
    })),
  ]);
  expect((await baselineOf(id))?.doneAt).toBe(day(14));
});

it("keeps the baseline, its values and the target label when the prompt is deleted", async () => {
  await seedPrompt();
  await seedAnswers(19, [{ mentioned: true, cited: false }]);
  const id = await create([PROMPT]);
  await change(day(20), "done", id);
  const before = await baselineOf(id);
  expect(before?.values).toHaveLength(6);
  expect(before?.values).toContainEqual({
    targetLabel: "Which SEO tools?",
    metric: "ai_visibility",
    weeks: 2,
    beforeValue: 100,
    beforeSample: 1,
  });

  await db.delete(aiPrompts);
  await runQueuedJobs();

  expect(await baselineOf(id)).toEqual(before);
});

it("starts no second job while one started within 10 minutes is live", async () => {
  await seedPrompt();
  const ids = [
    await create([PROMPT]),
    await create([PROMPT]),
    await create([PROMPT]),
  ];
  const jobsAfter = async (minutes: number, id: string) => {
    const at = new Date(Date.parse(day(20)) + minutes * 60_000);
    await change(at.toISOString(), "done", id);
    return (await db.select().from(growthJobs)).map((job) => job.kind);
  };

  expect(await jobsAfter(0, ids[0])).toEqual(["impactCapture"]);
  expect(await jobsAfter(9, ids[1])).toEqual(["impactCapture"]);
  expect(await baselineOf(ids[1])).not.toBeNull();
  expect(await jobsAfter(11, ids[2])).toEqual([
    "impactCapture",
    "impactCapture",
  ]);
});
