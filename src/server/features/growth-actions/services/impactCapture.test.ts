/* eslint-disable max-lines -- one suite for the impact capture and comparison jobs, sharing their seeding helpers */
import type { WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import {
  aiObservations,
  aiPrompts,
  contentItems,
  contentRecommendations,
  growthActionBaselines,
  growthActionEvents,
  growthActionMeasurements,
  growthActions,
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
import { ImpactService } from "./ImpactService";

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
const { seedPrompt, seedWrite, seedAnswers, seedRankChecks, dump } = support;

const PAGE = { kind: "page", url: "https://openseo.so/pricing" } as const;
const BLOG = { kind: "page", url: "https://openseo.so/blog" } as const;
const PROMPT = { kind: "prompt", promptId: "prompt" } as const;
const HIT = { mentioned: true, cited: true };
const MENTION = { mentioned: true, cited: false };
const MISS = { mentioned: false, cited: false };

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
    reason: null,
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

/** Search Console answers by the last day of the window asked for. */
const serveSearch = (rowsByEnd: Record<string, GscSearchAnalyticsRow[]>) =>
  querySearch.mockImplementation(
    async (_siteUrl, { endDate }) => rowsByEnd[endDate] ?? [],
  );

/** The checkpoints of the current completion per metric; `label` picks a target. */
async function impact(actionId: string, label = "") {
  const { rows } = await ImpactService.listImpact({
    projectId: "project",
    actionId,
  });
  return Object.fromEntries(
    rows
      .filter(
        (row) => row.supersededAt === null && row.targetLabel.includes(label),
      )
      .map((row) => [String(row.metric), row.checkpoints]),
  );
}

async function statusOf(actionId: string) {
  const [row] = await db
    .select()
    .from(growthActions)
    .where(eq(growthActions.id, actionId));
  return row.status;
}

/**
 * A prompt answered by chatgpt and gemini on the days around day 20. Before: 3
 * answers, 66.7% mentioned, 33.3% cited. After the first 2 weeks: 3 answers,
 * 66.7% mentioned, 0% cited.
 */
async function seedComparable() {
  await seedPrompt();
  await seedAnswers(10, [HIT, MISS]);
  await seedAnswers(12, [MENTION]);
  await seedAnswers(25, [MENTION, MENTION]);
  await seedAnswers(26, [MISS]);
}

/** A page action that is complete and has final before-values, Search Console answering. */
async function finalizedPage() {
  await connect();
  serveSearch({ "2026-03-20": [searchRow(PAGE.url, 10, 200, 4)] });
  const id = await create([PAGE]);
  await change(day(20), "done", id);
  await runQueuedJobs();
  expect(await dailyRun(23)).toBe(1);
  return id;
}

/** A metric whose checkpoints were all compared: before, after and change per checkpoint. */
const compared = (
  metric: string,
  figures: [before: number, after: number, delta: number][],
) => [
  metric,
  figures.map(([beforeValue, afterValue, delta]) => ({
    status: "compared",
    reason: null,
    beforeValue,
    afterValue,
    change: delta,
  })),
];

/** Days from the first to the last of a window, both included. */
const span = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

/** The 2, 4 and 8 week checkpoints closed for one reason. */
const closed = (reason: string, rest: object) =>
  Array.from({ length: 3 }, () => ({
    status: "not_enough_data",
    reason,
    ...rest,
  }));

it("compares prompt, keyword and page over equal 2, 4 and 8 week windows and measures the action once", async () => {
  await seedPrompt();
  await connect();
  // Day 10: three engines. Perplexity answers only before, so it is left out.
  await seedAnswers(-20, [HIT]);
  await seedAnswers(-5, [MISS]);
  await seedAnswers(10, [HIT, MISS, MENTION]);
  await seedAnswers(12, [MENTION, HIT]);
  await seedAnswers(25, [HIT, MISS]);
  await seedAnswers(30, [MENTION, MISS]);
  await seedAnswers(40, [HIT, HIT]);
  await seedAnswers(60, [MISS, MISS]);
  await seedRankChecks([
    [-20, 8, null],
    [-3, 4, 4],
    [8, 6, 9],
    [15, null, null],
    [22, 5, 9],
    [28, null, null],
    [45, 3, 3],
    [70, 2, null],
  ]);
  serveSearch({
    "2026-03-20": [
      searchRow(PAGE.url, 20, 400, 4),
      searchRow("https://openseo.so/", 99, 999, 1),
    ],
    "2026-04-03": [
      searchRow(PAGE.url, 10, 150, 3),
      searchRow("https://www.openseo.so/pricing/", 20, 300, 3),
    ],
    "2026-04-17": [searchRow(PAGE.url, 40, 800, 2.5)],
    "2026-05-15": [searchRow(PAGE.url, 50, 1000, 2)],
  });
  const id = await create([
    PROMPT,
    { kind: "keyword", keyword: "SEO Tools" },
    PAGE,
  ]);
  await change(day(20), "done", id);
  await runQueuedJobs();

  // The prompt and keyword 2 weeks are due on day 35, the page 3 days later.
  expect(await dailyRun(35)).toBe(1);
  expect(await statusOf(id)).toBe("measured");
  const early = await impact(id);
  expect(early.ai_visibility[0]).toMatchObject({ status: "compared" });
  expect(early.gsc_clicks[0]).toMatchObject({ status: "pending" });

  expect(await dailyRun(52)).toBe(1);
  expect(await dailyRun(80)).toBe(1);

  const final = await impact(id);
  expect(final).toMatchObject(
    Object.fromEntries([
      compared("ai_visibility", [
        [75, 50, -25],
        [60, 66.7, 6.7],
        [66.7, 50, -16.7],
      ]),
      compared("ai_citation_rate", [
        [50, 25, -25],
        [40, 50, 10],
        [50, 37.5, -12.5],
      ]),
      compared("rank_position", [
        [6, 5, -1],
        [5, 4, -1],
        [6, 3.3, -2.7],
      ]),
      compared("gsc_clicks", [
        [20, 30, 10],
        [20, 40, 20],
        [20, 50, 30],
      ]),
      compared("gsc_impressions", [
        [400, 450, 50],
        [400, 800, 400],
        [400, 1000, 600],
      ]),
      compared("gsc_position", [
        [4, 3, -1],
        [4, 2.5, -1.5],
        [4, 2, -2],
      ]),
    ]),
  );
  for (const { weeks, ...window } of (
    await ImpactService.listImpact({ projectId: "project", actionId: id })
  ).rows[0].checkpoints) {
    expect(span(window.beforeFrom, window.beforeTo)).toBe(weeks * 7);
    expect(span(window.afterFrom, window.afterTo)).toBe(weeks * 7);
  }
  const measured = await db
    .select()
    .from(growthActionEvents)
    .where(eq(growthActionEvents.toStatus, "measured"));
  expect(measured).toMatchObject([{ actorKind: "system", reason: "measured" }]);

  // Nothing is left to do: a repeated run writes nothing and starts no job.
  const stored = await dump();
  const rows = await db.select().from(growthActionMeasurements);
  expect(await dailyRun(81)).toBe(0);
  await runImpactCaptureJob({ projectId: "project" }, step);
  expect(await dump()).toEqual(stored);
  expect(await db.select().from(growthActionMeasurements)).toEqual(rows);
});

it("closes what has no data with a reason, leaves the action done and stores null, not 0", async () => {
  await seedPrompt();
  // Two answers are too few; nothing after.
  await seedAnswers(10, [MENTION, MISS]);
  const id = await create([
    PROMPT,
    { kind: "keyword", keyword: "untracked" },
    PAGE,
  ]);
  await change(day(20), "done", id);

  expect(await dailyRun(80)).toBe(1);

  const empty = { afterValue: null, afterSample: 0 };
  const stored = await impact(id);
  expect(stored).toMatchObject({
    ai_visibility: closed("too_few_answers", {
      beforeValue: 50,
      beforeSample: 2,
      ...empty,
    }),
    ai_citation_rate: closed("too_few_answers", {
      beforeValue: 0,
      beforeSample: 2,
      ...empty,
    }),
    rank_position: closed("no_rank_data", {
      beforeValue: null,
      beforeSample: 0,
      ...empty,
    }),
    // No connection: closed at once, though the before-values never became final.
    gsc_clicks: closed("not_connected", {
      beforeValue: null,
      afterValue: null,
    }),
    gsc_impressions: closed("not_connected", {
      beforeValue: null,
      afterValue: null,
    }),
    gsc_position: closed("not_connected", {
      beforeValue: null,
      afterValue: null,
    }),
  });
  expect(await statusOf(id)).toBe("done");
  const jobs = await db.select().from(growthJobs);
  expect(new Set(jobs.map((job) => job.kind))).toEqual(
    new Set(["impactCapture"]),
  );
});

it("says that a prompt names the brand instead of showing a sample of 0", async () => {
  await seedPrompt();
  await db.update(aiPrompts).set({ text: "Is OpenSEO good?" });
  await seedAnswers(10, [HIT, HIT, HIT]);
  await db.update(aiObservations).set({ branded: true });
  const id = await create([PROMPT]);

  await change(day(20), "done", id);
  const values = (await baselineOf(id))?.values ?? [];
  expect(values.map((v) => [v.beforeSample, v.reason])).toEqual(
    Array.from({ length: 6 }, () => [null, "branded_prompt"]),
  );

  expect(await dailyRun(80)).toBe(1);
  const unmeasured = closed("branded_prompt", {
    beforeValue: null,
    beforeSample: null,
    afterValue: null,
    afterSample: null,
  });
  expect(await impact(id)).toMatchObject({
    ai_visibility: unmeasured,
    ai_citation_rate: unmeasured,
  });
});

it("lists a completed action without a target as not enough data", async () => {
  await seedPrompt();
  const measured = await create([PROMPT]);
  const id = await create([]);
  await change(day(10), "done", measured);
  await change(day(20), "done", id);

  // Newest completion first, with the two metrics of the prompt after it.
  const { rows } = await ImpactService.listImpact({ projectId: "project" });
  expect(rows.map((row) => row.actionId)).toEqual([id, measured, measured]);
  expect(rows[0]).toMatchObject({
    metric: null,
    doneAt: day(20),
    checkpoints: closed("no_target", {
      beforeValue: null,
      beforeSample: null,
      afterValue: null,
      afterSample: null,
      change: null,
    }),
  });
  expect(await statusOf(id)).toBe("done");
});

it("closes a page with too few impressions, or no impressions on one side for the position", async () => {
  await connect();
  // Before: 20 impressions on pricing, none on blog. After: none on pricing, 60 on blog.
  serveSearch({
    "2026-03-20": [searchRow(PAGE.url, 1, 20, 3)],
    "2026-04-03": [searchRow(BLOG.url, 5, 60, 2)],
  });
  const id = await create([PAGE, BLOG]);
  await change(day(20), "done", id);

  expect(await dailyRun(38)).toBe(1);

  const [pricing, blog] = [
    await impact(id, "pricing"),
    await impact(id, "blog"),
  ];
  expect(pricing.gsc_clicks[0]).toMatchObject({
    status: "not_enough_data",
    reason: "no_impressions",
    beforeValue: 1,
    beforeSample: 20,
    afterValue: null,
    afterSample: 0,
  });
  expect(blog.gsc_clicks[0]).toMatchObject({
    status: "compared",
    beforeValue: null,
    beforeSample: 0,
    afterValue: 5,
    afterSample: 60,
    change: null,
  });
  expect(blog.gsc_position[0]).toMatchObject({
    status: "not_enough_data",
    reason: "no_impressions",
  });
});

it("keeps a page pending while Search Console is down, then compares it", async () => {
  const id = await finalizedPage();
  querySearch.mockRejectedValue(new GscApiError(503, "unavailable"));

  expect(await dailyRun(38)).toBe(1);
  expect((await impact(id)).gsc_clicks[0]).toMatchObject({
    status: "pending",
    reason: null,
  });

  serveSearch({ "2026-04-03": [searchRow(PAGE.url, 12, 300, 2)] });
  expect(await dailyRun(39)).toBe(1);
  expect((await impact(id)).gsc_clicks[0]).toMatchObject({
    status: "compared",
    beforeValue: 10,
    afterValue: 12,
    change: 2,
  });
});

it("gives up a page 7 days after it came due and stops the daily jobs", async () => {
  const id = await finalizedPage();
  querySearch.mockRejectedValue(new GscApiError(503, "unavailable"));
  const first = async () => (await impact(id)).gsc_clicks[0];

  expect(await dailyRun(38)).toBe(1);
  expect(await dailyRun(45)).toBe(1);
  expect(await first()).toMatchObject({ status: "pending" });

  expect(await dailyRun(46)).toBe(1);
  expect(await first()).toMatchObject({
    status: "not_enough_data",
    reason: "not_connected",
    beforeValue: 10,
    afterValue: null,
  });
  // The 4 and 8 week checkpoints are not due yet.
  expect((await impact(id)).gsc_clicks[1]).toMatchObject({ status: "pending" });
  expect(await dailyRun(47)).toBe(0);
});

it("keeps the compared result and label of a deleted prompt and closes its later checkpoints", async () => {
  await seedComparable();
  const id = await create([PROMPT]);
  await change(day(20), "done", id);
  expect(await dailyRun(35)).toBe(1);

  await db.delete(aiPrompts);
  expect(await dailyRun(80)).toBe(1);

  const { rows } = await ImpactService.listImpact({
    projectId: "project",
    actionId: id,
  });
  expect(rows).toMatchObject([
    {
      metric: "ai_citation_rate",
      checkpoints: [{ change: -33.3 }, { change: null }, { change: null }],
    },
    {
      metric: "ai_visibility",
      targetLabel: "Which SEO tools?",
      targetRemoved: true,
      checkpoints: [
        { status: "compared", beforeValue: 66.7, afterValue: 66.7, change: 0 },
        {
          status: "not_enough_data",
          reason: "target_removed",
          beforeValue: 66.7,
        },
        {
          status: "not_enough_data",
          reason: "target_removed",
          beforeValue: 66.7,
        },
      ],
    },
  ]);
});

it("keeps the compared history of a measured action completed again", async () => {
  await seedComparable();
  const id = await create([PROMPT]);
  await change(day(20), "done", id);
  expect(await dailyRun(35)).toBe(1);
  expect(await statusOf(id)).toBe("measured");

  await change(day(40), "open", id);
  await change(day(42), "done", id);

  const { rows } = await ImpactService.listImpact({
    projectId: "project",
    actionId: id,
  });
  expect(rows.filter((row) => row.metric === "ai_visibility")).toMatchObject([
    {
      doneAt: day(42),
      supersededAt: null,
      checkpoints: [
        { status: "pending" },
        { status: "pending" },
        { status: "pending" },
      ],
    },
    {
      doneAt: day(20),
      supersededAt: day(42),
      checkpoints: [
        { status: "compared", beforeValue: 66.7, afterValue: 66.7 },
        { status: "not_enough_data", reason: "reopened" },
        { status: "not_enough_data", reason: "reopened" },
      ],
    },
  ]);
});

it("closes the due checkpoints of an action that stays reopened", async () => {
  await seedComparable();
  const id = await create([PROMPT]);
  await change(day(20), "done", id);
  await change(day(30), "open", id);

  expect(await dailyRun(35)).toBe(1);

  expect((await impact(id)).ai_visibility).toMatchObject([
    {
      status: "not_enough_data",
      reason: "reopened",
      beforeValue: 66.7,
      afterValue: null,
    },
    { status: "pending" },
    { status: "pending" },
  ]);
  expect(await statusOf(id)).toBe("open");
});

it("marks a compared action measured on the next daily run when the first attempt fails", async () => {
  await seedComparable();
  const id = await create([PROMPT]);
  await change(day(20), "done", id);
  // The comparison is saved by the first batch, the status change by the second.
  runBatch
    .mockImplementationOnce(testDb.runBatch)
    .mockRejectedValueOnce(new Error("database is busy"));

  expect(await dailyRun(35)).toBe(1);
  expect((await impact(id)).ai_visibility[0]).toMatchObject({
    status: "compared",
  });
  expect(await statusOf(id)).toBe("done");

  expect(await dailyRun(36)).toBe(1);
  expect(await statusOf(id)).toBe("measured");
  expect(await dailyRun(37)).toBe(0);
});
