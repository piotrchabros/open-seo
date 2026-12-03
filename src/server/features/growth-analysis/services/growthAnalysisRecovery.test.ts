// A drop is solved only when it is measured back at the level before it.
import type { WorkflowStep } from "cloudflare:workers";
import { eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiObservations,
  botHits,
  growthActionEvidence,
  gscConnections,
  rankCheckRuns,
  rankSnapshots,
  rankTrackingKeywords,
  trafficSites,
} from "@/db/schema";
import {
  day,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { toRankTrackingTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";
import type { GscSearchAnalyticsRequest } from "@/server/lib/gscClient";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import { GrowthAnalysisService } from "./GrowthAnalysisService";
import { runGrowthAnalysisJob } from "./growthAnalysisJob";

const h = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    queue: new Array<GrowthJobPayload>(),
    google: vi.fn<(startDate: string) => object[]>(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    AUTH_MODE: "local_noauth",
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async ({ params }: { params: GrowthJobPayload }) =>
        void h.queue.push(params),
    },
  },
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
      { startDate }: GscSearchAnalyticsRequest,
    ) => h.google(startDate),
  }),
}));

const { db } = h.testDb;
const { seedPrompt, seedAnswers, seedRankChecks, statuses, sources, userSets } =
  growthActionTestSupport(h.testDb);

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

/** Runs an analysis on a day and returns the status of every action. */
async function analyzeOn(n: number) {
  vi.setSystemTime(day(n));
  const customer = {
    organizationId: "organization",
    userId: "person",
    userEmail: "person@openseo.so",
    projectId: "project",
  };
  await GrowthAnalysisService.start({ customer, maxCostUsd: 0 });
  // A completed action also queues its impact capture, which is another job.
  for (const job of h.queue.splice(0))
    if (job.kind === "growthAnalysis") await runGrowthAnalysisJob(job, step);
  return statuses();
}

const states = async (dedupeKey: string) =>
  (await sources(dedupeKey)).map((source) => source.state);

beforeEach(async () => {
  await h.testDb.seedProject();
  h.google.mockReturnValue([]);
});

type Page = [clicks: number, impressions: number, position: number];
const clicks = (n: number): Page => [n, 1000, 30];
const row = (page: string, metrics: Page) => ({
  keys: [`https://openseo.so/${page}`],
  clicks: metrics[0],
  impressions: metrics[1],
  position: metrics[2],
});

describe("Search Console", () => {
  const KEPT = "optimize:page:openseo.so/kept";
  const GOOD: Page = [50, 1000, 30];
  const LOW: Page = [20, 1000, 40];

  beforeEach(async () => {
    await db.insert(gscConnections).values({
      id: "connection",
      projectId: "project",
      organizationId: "organization",
      siteUrl: "sc-domain:openseo.so",
      connectedByUserId: "person",
    });
  });

  /** The page in the previous and the current 28 days, beside `others` more. */
  const googleHas = (before: Page, now: Page, others = 0) =>
    h.google.mockImplementation((startDate) => {
      const age = Date.now() - Date.parse(startDate);
      return [
        row("kept", age > 40 * 86_400_000 ? before : now),
        ...Array.from({ length: others }, (_, i) => row(`page-${i}`, GOOD)),
      ];
    });

  async function keepDrop(low: Page) {
    googleHas(GOOD, low);
    await analyzeOn(20);
    await userSets(KEPT, "open", 20);
    googleHas(low, GOOD);
  }

  it("completes a kept page that is back, and reopens it on a new drop", async () => {
    await keepDrop(LOW);
    expect(await analyzeOn(48)).toEqual({ [KEPT]: "done" });
    expect(await states(KEPT)).toEqual(["resolved", "resolved"]);

    // Search Console data ends three days back, so a return shows days later.
    googleHas(GOOD, LOW);
    expect(await analyzeOn(55)).toEqual({ [KEPT]: "open" });
  });

  it.each<[string, Page, () => unknown]>([
    [
      "has no stored reference",
      LOW,
      () =>
        db
          .delete(growthActionEvidence)
          .where(like(growthActionEvidence.evidenceKey, "%:reference")),
    ],
    [
      "has 80 % of its clicks",
      clicks(20),
      () => googleHas(clicks(20), clicks(40)),
    ],
    [
      "is three positions short",
      [50, 1000, 40],
      () => googleHas([50, 1000, 40], [50, 1000, 33]),
    ],
    ["has under 100 impressions", LOW, () => googleHas(LOW, [50, 99, 30])],
    [
      "is in a read cut off at the row limit",
      LOW,
      () => googleHas(LOW, GOOD, 24_999),
    ],
    [
      "cannot be read",
      LOW,
      () =>
        h.google.mockImplementation(() => {
          throw new Error("Google is down");
        }),
    ],
  ])("leaves a kept page open when it %s", async (_name, low, change) => {
    await keepDrop(low);
    await change();

    // A failed read also proposes the missing setup.
    expect(await analyzeOn(48)).toMatchObject({ [KEPT]: "open" });
    expect(await states(KEPT)).not.toContain("resolved");
  });

  it("keeps the first reference while the drop is reported again from a lower level", async () => {
    googleHas(clicks(100), clicks(50));
    await analyzeOn(20);
    await userSets(KEPT, "open", 20);
    googleHas(clicks(80), clicks(40));
    await analyzeOn(30);

    googleHas(clicks(40), clicks(80));
    expect(await analyzeOn(58)).toEqual({ [KEPT]: "open" });
    expect(await states(KEPT)).not.toContain("resolved");

    googleHas(clicks(40), clicks(100));
    expect(await analyzeOn(59)).toEqual({ [KEPT]: "done" });
  });
});

describe("AI answers", () => {
  const PROMPT = "content:prompt:prompt";
  const ALL = [true, true, true];
  const NONE = [false, false, false];

  /** One run a day from day `n`: per engine, whether it names and cites you. */
  async function seedRuns(n: number, runs: boolean[][]) {
    for (const [i, run] of runs.entries())
      await seedAnswers(
        n + i,
        run.map((own) => ({ mentioned: own, cited: own })),
      );
  }

  /** Mentions and citations fell by day 20; the user marks the action done. */
  async function finishDrop() {
    await seedPrompt();
    await seedRuns(-20, [ALL, ALL, ALL, ALL]);
    await seedRuns(5, [NONE, NONE, NONE, NONE]);
    await analyzeOn(20);
    await userSets(PROMPT, "done", 20);
    expect(await states(PROMPT)).toEqual(["open", "open"]);
  }

  it("resolves both drops of a done action, and reopens it on a new drop", async () => {
    await finishDrop();
    await seedRuns(50, [ALL, ALL, ALL, ALL]);
    expect(await analyzeOn(60)).toEqual({ [PROMPT]: "done" });
    expect(await states(PROMPT)).toEqual(["resolved", "resolved"]);

    await seedRuns(70, [NONE, NONE, NONE, NONE]);
    expect(await analyzeOn(90)).toEqual({ [PROMPT]: "open" });
  });

  const TWO = [true, true];
  const MISS = [false, true, true];
  it.each<[string, boolean[][], boolean]>([
    ["an engine of the reference is missing", [TWO, TWO, TWO, TWO, TWO], false],
    ["an answer failed", [ALL, ALL, ALL, ALL], true],
    ["there are only nine answers", [ALL, ALL, ALL], false],
    ["it is 17 points short", [MISS, MISS, ALL, ALL], false],
  ])("does not resolve a drop when %s", async (_name, runs, oneFailed) => {
    await finishDrop();
    await seedRuns(50, runs);
    if (oneFailed)
      await db
        .update(aiObservations)
        .set({ status: "failed" })
        .where(eq(aiObservations.id, "answer-50-0"));

    expect(await analyzeOn(60)).toEqual({ [PROMPT]: "done" });
    expect(await states(PROMPT)).not.toContain("resolved");
  });
});

describe("rank tracking", () => {
  const PRICING = "optimize:page:openseo.so/pricing";
  const KEYWORD = "keyword-openseo.so";

  /** A check with its own date: seedRankChecks stamps the real clock. */
  async function rankCheck(
    n: number,
    position: number | null,
    trackingKeywordId = KEYWORD,
  ) {
    const at = toRankTrackingTimestamp(new Date(day(n)));
    await db.insert(rankCheckRuns).values({
      id: `check-${n}`,
      configId: "openseo.so",
      projectId: "project",
      status: "completed",
      startedAt: at,
    });
    await db.insert(rankSnapshots).values({
      runId: `check-${n}`,
      trackingKeywordId,
      keyword: trackingKeywordId,
      device: "desktop",
      position,
      url: position === null ? null : "https://openseo.so/pricing",
      checkedAt: at,
    });
  }

  async function keepDrop() {
    await seedRankChecks([]);
    await rankCheck(10, 3);
    // Near the depth of 20, so that "not found" is no new drop of five.
    await rankCheck(19, 18);
    await analyzeOn(20);
    await userSets(PRICING, "open", 20);
  }

  it("completes a kept page once its keyword is back", async () => {
    await keepDrop();
    await rankCheck(28, 3);

    expect(await analyzeOn(30)).toEqual({ [PRICING]: "done" });
  });

  it.each<[string, () => Promise<unknown>]>([
    ["is three places short", () => rankCheck(28, 6)],
    ["is not found", () => rankCheck(28, null)],
    [
      "is missing from the newest run",
      async () => {
        await rankCheck(28, 3);
        await db.insert(rankTrackingKeywords).values({
          id: "other",
          configId: "openseo.so",
          keyword: "other",
        });
        await rankCheck(29, 3, "other");
      },
    ],
  ])("leaves a kept page open when its keyword %s", async (_name, recheck) => {
    await keepDrop();
    await recheck();

    expect(await analyzeOn(30)).toEqual({ [PRICING]: "open" });
    expect(await states(PRICING)).not.toContain("resolved");
  });
});

describe("AI bot errors", () => {
  const BROKEN = "technical:broken-page:openseo.so";

  /** One hit of the same page on day `n` per status. */
  const seedHits = (n: number, hitStatuses: number[]) =>
    db.insert(botHits).values(
      hitStatuses.map((status, i) => ({
        id: `hit-${n}-${i}`,
        siteId: "site",
        ts: day(n),
        botId: "ChatGPT-User",
        verified: true,
        path: "/guide",
        status,
      })),
    );

  it.each([
    ["completes it after three healthy hits", [200, 200, 200], "done"],
    ["leaves it open after only two hits", [200, 200], "open"],
    [
      "leaves it open when the page now fails with a 500",
      [200, 200, 200, 500],
      "open",
    ],
  ])("a kept action: %s", async (_name, recheck, status) => {
    await db.insert(trafficSites).values({
      id: "site",
      projectId: "project",
      method: "snippet",
      tokenHash: "hash",
      tokenHint: "hint",
      createdAt: day(1),
    });
    await seedHits(10, [404, 404, 404]);
    await analyzeOn(20);
    await userSets(BROKEN, "open", 20);

    // The 404 hits are outside the 28 days by now.
    await seedHits(50, recheck);

    // The other sources are missing, so their setup is proposed too.
    expect(await analyzeOn(60)).toMatchObject({ [BROKEN]: status });
    expect((await states(BROKEN)).includes("resolved")).toBe(status === "done");
  });
});
