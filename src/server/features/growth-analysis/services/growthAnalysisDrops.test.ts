import type { WorkflowStep } from "cloudflare:workers";
import { eq, inArray } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import {
  aiMatches,
  contentItems,
  rankSnapshots,
  aiObservations,
  aiPrompts,
  aiRuns,
  gscConnections,
} from "@/db/schema";
import {
  day,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { toRankTrackingTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";
import type { GscSearchAnalyticsRequest } from "@/server/lib/gscClient";
import { collectSource } from "./analysisCandidates";
import { GrowthAnalysisService } from "./GrowthAnalysisService";
import { runGrowthAnalysisJob } from "./growthAnalysisJob";

type Job = Parameters<typeof runGrowthAnalysisJob>[0];

const h = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    queue: new Array<Job>(),
    google: vi.fn<(startDate: string) => object[]>(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    AUTH_MODE: "local_noauth",
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async ({ params }: { params: Job }) => void h.queue.push(params),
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
const { seedPrompt, seedRankChecks, statuses, dump } = growthActionTestSupport(
  h.testDb,
);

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
  for (const job of h.queue.splice(0)) await runGrowthAnalysisJob(job, step);
  return statuses();
}

beforeEach(async () => {
  await h.testDb.seedProject();
  h.google.mockReturnValue([]);
});

it("withdraws a click drop once its page recovers, while other pages lose clicks", async () => {
  await db.insert(gscConnections).values({
    id: "connection",
    projectId: "project",
    organizationId: "organization",
    siteUrl: "sc-domain:openseo.so",
    connectedByUserId: "person",
  });
  /** Clicks per page, before and now; null is a page Google does not list. */
  const googleHas = (
    pages: Record<string, [before: number, now: number | null]>,
    othersLose: number,
  ) => {
    const all = { ...pages };
    for (const i of [0, 1, 2, 3, 4])
      all[`other-${i}`] = [1000, 1000 - othersLose];
    h.google.mockImplementation((startDate) =>
      Object.entries(all).flatMap(([page, [before, now]]) => {
        // The current 28 days start in the second half of February.
        const clicks = startDate > "2026-02-10" ? now : before;
        const keys = [`https://openseo.so/${page}`];
        return clicks === null
          ? []
          : { keys, clicks, impressions: 5000, position: 30 };
      }),
    );
  };
  const recovered = "optimize:page:openseo.so/recovered";
  const gone = "optimize:page:openseo.so/gone";

  googleHas({ recovered: [50, 20], gone: [50, 20] }, 1);
  expect(await analyzeOn(20)).toEqual({
    [recovered]: "proposed",
    [gone]: "proposed",
  });

  googleHas({ recovered: [50, 50], gone: [50, null] }, 1);
  const after = { [recovered]: "no_longer_applies", [gone]: "proposed" };
  expect(await analyzeOn(21)).toEqual(after);

  // Now the five biggest losses are all other pages.
  googleHas({ recovered: [50, 50], gone: [50, null] }, 60);
  expect(await analyzeOn(22)).toEqual(after);
});

const answers = (period: string, promptId: string) =>
  ["chatgpt", "gemini"].map((engine) => `${period}-${promptId}-${engine}`);

it("withdraws a visibility drop once its prompt recovers, while ten other prompts move", async () => {
  const others = Array.from({ length: 10 }, (_, i) => `other-${i}`);
  await seedPrompt("project", "recovered");
  await db.insert(aiPrompts).values(
    ["falling", ...others].map((id) => ({
      id,
      trackerId: "recovered-tracker",
      topic: "Tools",
      text: id,
      createdAt: day(1),
    })),
  );
  for (const [period, n] of [
    ["before", -15],
    ["now", 5],
  ] as const) {
    await db.insert(aiRuns).values({
      id: period,
      trackerId: "recovered-tracker",
      projectId: "project",
      trigger: "manual",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt: day(n),
    });
    for (const promptId of ["recovered", "falling", ...others])
      for (const engine of ["chatgpt", "gemini"] as const) {
        const id = `${period}-${promptId}-${engine}`;
        await db.insert(aiObservations).values({
          id,
          runId: period,
          promptId,
          engine,
          branded: false,
          status: "completed",
          answerMarkdown: "Answer",
        });
        await db.insert(aiMatches).values({
          id,
          observationId: id,
          name: "OpenSEO",
          domain: "openseo.so",
          own: true,
          mentioned: true,
          cited: false,
        });
      }
  }
  const setMentioned = (mentioned: boolean, ids: string[]) =>
    db.update(aiMatches).set({ mentioned }).where(inArray(aiMatches.id, ids));

  // One prompt falls to 0 %, one to 50 %.
  await setMentioned(false, [
    ...answers("now", "recovered"),
    "now-falling-gemini",
  ]);
  expect(await analyzeOn(20)).toEqual({
    "content:prompt:recovered": "proposed",
    "content:prompt:falling": "proposed",
  });
  // Both engines were asked, so the evidence names them for the AI Agent.
  const evidence = (await dump()).evidence;
  expect(evidence.length).toBeGreaterThan(0);
  expect(evidence.map((row) => row.engines)).toEqual(
    evidence.map(() => "ChatGPT, Gemini"),
  );

  // The ten biggest moves are now gains of other prompts.
  await setMentioned(true, answers("now", "recovered"));
  await setMentioned(
    false,
    others.flatMap((id) => answers("before", id)),
  );
  expect(await analyzeOn(21)).toEqual({
    "content:prompt:recovered": "no_longer_applies",
    "content:prompt:falling": "proposed",
  });
});

it("gives a ranking drop the key event rate of its page", async () => {
  await seedRankChecks([
    [10, 3, 3],
    [19, 15, 15],
  ]);
  await db.update(rankSnapshots).set({ url: "https://openseo.so/pricing" });
  // Snapshots are stamped with the clock; the compared days are 9 days apart.
  for (const n of [10, 19])
    await db
      .update(rankSnapshots)
      .set({ checkedAt: toRankTrackingTimestamp(new Date(day(n))) })
      .where(eq(rankSnapshots.runId, `openseo.so-${n}`));

  const { candidates } = await collectSource("project", "rank_tracking", {
    now: day(20),
    rates: { "openseo.so/pricing": 0.9 },
  });

  expect(candidates[0].factors.business).toBe(0.9);
});

it("dates the indexing input by the newest index check", async () => {
  const item = (id: string, indexCheckedAt: string) => ({
    id,
    projectId: "project",
    origin: "prompt" as const,
    authorId: "person",
    createdAt: day(1),
    updatedAt: day(1),
    title: id,
    status: "published" as const,
    indexState: "indexed" as const,
    indexCheckedAt,
  });
  await h.testDb.client.execute(
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('person', 'Person', 'person@openseo.so', 1, 0, 0)",
  );
  await db.insert(contentItems).values([item("a", day(5)), item("b", day(12))]);

  const { input } = await collectSource("project", "indexing", {
    now: day(20),
    rates: {},
  });

  expect(input).toMatchObject({ status: "used", toDate: day(12).slice(0, 10) });
});
