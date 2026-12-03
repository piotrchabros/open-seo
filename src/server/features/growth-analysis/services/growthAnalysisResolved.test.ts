// When an analysis may call a signal solved: only after it measured the fix.
import type { WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { chunk } from "remeda";
import { beforeEach, expect, it, vi } from "vitest";
import {
  aiMatches,
  aiObservations,
  contentItems,
  contentRecommendations,
  growthActions,
  gscConnections,
  projectCompetitors,
  readinessAudits,
  readinessChecks,
  readinessResults,
} from "@/db/schema";
import {
  day,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import type { GscSearchAnalyticsRequest } from "@/server/lib/gscClient";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import type { GrowthActionStatus } from "@/types/schemas/growthActions";
import type {
  ReadinessCheck,
  ReadinessOutcome,
} from "@/types/schemas/readiness";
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
const { seedPrompt, seedAnswers, statuses, sources, userSets, action, syncAt } =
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
  await db.insert(gscConnections).values({
    id: "connection",
    projectId: "project",
    organizationId: "organization",
    siteUrl: "sc-domain:openseo.so",
    connectedByUserId: "person",
  });
});

/** Google lists these pages, the same in both periods. */
const googleHas = (
  pages: Record<string, [position: number, impressions: number]>,
) =>
  h.google.mockImplementation(() =>
    Object.entries(pages).map(([page, [position, impressions]]) => ({
      keys: [`https://openseo.so/${page}`],
      clicks: 10,
      impressions,
      position,
    })),
  );
const KEPT = "optimize:page:openseo.so/kept";
const DONE = "optimize:page:openseo.so/done";
const DISMISSED = "optimize:page:openseo.so/dismissed";

it("resolves a page that now ranks at the top in every status, and returns it when it falls back", async () => {
  const at = (position: number) =>
    googleHas({
      kept: [position, 1000],
      done: [position, 1000],
      dismissed: [position, 1000],
    });
  at(8);
  await analyzeOn(20);
  await userSets(KEPT, "open", 20);
  await userSets(DONE, "done", 20);
  await userSets(DISMISSED, "dismissed", 20);

  at(2);
  expect(await analyzeOn(21)).toEqual({
    [KEPT]: "done",
    [DONE]: "done",
    [DISMISSED]: "dismissed",
  });

  // Search Console data ends three days back, so a return shows days later.
  at(8);
  expect(await analyzeOn(26)).toEqual({
    [KEPT]: "open",
    [DONE]: "open",
    [DISMISSED]: "proposed",
  });
});

it.each<[string, () => void]>([
  ["ranks below the range", () => googleHas({ kept: [25, 1000] })],
  ["has too few impressions", () => googleHas({ kept: [2, 10] })],
  ["is missing from the rows", () => googleHas({ other: [2, 1000] })],
  [
    "is in a read cut off at the row limit",
    () =>
      googleHas({
        kept: [2, 1000],
        ...Object.fromEntries(
          Array.from({ length: 24_999 }, (_, i) => [`page-${i}`, [2, 1000]]),
        ),
      }),
  ],
  [
    "cannot be read",
    () =>
      h.google.mockImplementation(() => {
        throw new Error("Google is down");
      }),
  ],
])("leaves a kept page open when it %s", async (_name, change) => {
  googleHas({ kept: [8, 1000] });
  await analyzeOn(20);
  await userSets(KEPT, "open", 20);

  change();

  // A failed read also proposes the missing setup.
  expect(await analyzeOn(21)).toMatchObject({ [KEPT]: "open" });
  expect(await states(KEPT)).not.toContain("resolved");
});

it("leaves a kept page open when its recommendation is solved and it still ranks low", async () => {
  const article = (id: string, revisesItemId: string | null) =>
    db.insert(contentItems).values({
      id,
      projectId: "project",
      revisesItemId,
      origin: "prompt",
      title: id,
      status: "published",
      authorId: "person",
      publicationUrl: "https://openseo.so/kept",
      createdAt: day(1),
      updatedAt: day(1),
    });
  await article("article", null);
  await db.insert(contentRecommendations).values({
    id: "optimize",
    projectId: "project",
    type: "optimize",
    contentItemId: "article",
    reasonKey: "no_content",
    priority: 100,
    source: "visibility",
    dedupeKey: "optimize:article",
    createdAt: day(1),
    updatedAt: day(1),
  });
  googleHas({ kept: [8, 1000] });
  await analyzeOn(20);
  await userSets(KEPT, "open", 20);

  // A published revision closes the recommendation, not the low ranking.
  await article("revision", "article");
  await db
    .update(contentRecommendations)
    .set({ status: "done", closedByUser: false, updatedAt: day(21) })
    .where(eq(contentRecommendations.id, "optimize"));

  expect(await analyzeOn(21)).toEqual({ [KEPT]: "open" });
  const { score } = await action(KEPT);
  await syncAt(21.5);
  expect(await action(KEPT)).toMatchObject({ status: "open", score });
});

const GAP = "content:prompt:prompt";

/** Three answers on day `n` that name a tracked competitor, never the brand. */
async function seedGap(n: number) {
  await seedAnswers(
    n,
    Array.from({ length: 3 }, () => ({ mentioned: false, cited: false })),
  );
  await db.insert(aiMatches).values(
    [0, 1, 2].map((i) => ({
      id: `rival-${n}-${i}`,
      observationId: `answer-${n}-${i}`,
      name: "Alpha",
      domain: "alpha.io",
      own: false,
      mentioned: true,
      cited: false,
    })),
  );
}

/** Day 20 finds a competitor gap, the user decides, and day 21 names the brand. */
async function gapThenMention(status: GrowthActionStatus) {
  await seedPrompt();
  await db.insert(projectCompetitors).values({
    id: "alpha",
    projectId: "project",
    domain: "alpha.io",
    updatedBy: "user",
  });
  await seedGap(5);
  await analyzeOn(20);
  await userSets(GAP, status, 20);
  await seedAnswers(21, [{ mentioned: true, cited: false }]);
}

// For content, solved means that the article is published.
it.each(["open", "in_progress"] as const)(
  "leaves a kept content action %s when the brand is named without an article",
  async (status) => {
    await gapThenMention(status);

    expect(await analyzeOn(22)).toEqual({ [GAP]: status });
    expect(await states(GAP)).toEqual(["withdrawn"]);
  },
);

it.each([
  ["returns a dismissed", "dismissed", false, "proposed"],
  ["returns a done", "done", false, "open"],
  [
    "does not return, after a failed answer, a dismissed",
    "dismissed",
    true,
    "dismissed",
  ],
  ["does not return, after a failed answer, a done", "done", true, "done"],
] as const)(
  "%s content action when its competitor gap reappears",
  async (_name, status, oneFailed, returned) => {
    await gapThenMention(status);
    if (oneFailed)
      await db.insert(aiObservations).values({
        id: "failed",
        runId: "run-21",
        promptId: "prompt",
        engine: "gemini",
        branded: false,
        status: "failed",
      });
    expect(await analyzeOn(22)).toEqual({ [GAP]: status });

    // The earlier answers are outside both windows, so only the gap is reported.
    await seedGap(79);

    expect(await analyzeOn(80)).toEqual({ [GAP]: returned });
  },
);

/** A finished readiness check on day `n`: the outcome of one check per page. */
async function readinessCheck(
  n: number,
  check: ReadinessCheck,
  pages: Record<string, ReadinessOutcome>,
) {
  const auditId = `check-${n}`;
  await db.insert(readinessAudits).values({
    id: auditId,
    projectId: "project",
    status: "completed",
    urlCount: 1,
    createdBy: "person",
    createdAt: day(n),
    completedAt: day(n),
  });
  // D1 binds at most 100 values per statement.
  for (const group of chunk(Object.entries(pages), 25)) {
    await db.insert(readinessResults).values(
      group.map(([page]) => ({
        id: `${auditId}-${page}`,
        auditId,
        url: `https://openseo.so/${page}`,
        status: "checked" as const,
      })),
    );
    await db.insert(readinessChecks).values(
      group.map(([page, outcome]) => ({
        resultId: `${auditId}-${page}`,
        check,
        outcome,
      })),
    );
  }
}
const manyPages = (count: number): Record<string, ReadinessOutcome> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`p${i}`, "pass"]),
  );
const readinessKey = (check: ReadinessCheck) =>
  `technical:readiness-${check}:openseo.so`;

it.each<[string, ReadinessCheck, Record<string, ReadinessOutcome>, string]>([
  [
    "completes it once every page passes",
    "structure",
    { guide: "pass" },
    "done",
  ],
  [
    "leaves it open when the check no longer applies to the page",
    "structure",
    { guide: "na" },
    "open",
  ],
  [
    "leaves it open for the crawl check, which passes without a robots.txt",
    "crawl",
    { guide: "pass" },
    "open",
  ],
  [
    "leaves it open when the list of results is cut off",
    "structure",
    { guide: "pass", ...manyPages(499) },
    "open",
  ],
])("a kept readiness action: %s", async (_name, check, recheck, status) => {
  await readinessCheck(10, check, { guide: "fail", other: "pass" });
  await analyzeOn(20);
  await userSets(readinessKey(check), "open", 20);

  await readinessCheck(12, check, recheck);

  expect(await analyzeOn(21)).toEqual({ [readinessKey(check)]: status });
});

it("keeps reporting a failing page when repeated checks of other pages fill the result limit", async () => {
  await readinessCheck(5, "structure", { guide: "fail" });
  for (let n = 6; n <= 16; n++)
    await readinessCheck(n, "structure", manyPages(50));

  expect(await analyzeOn(20)).toEqual({
    [readinessKey("structure")]: "proposed",
  });
});

it("does not bring back a solved readiness action when another page is checked", async () => {
  await readinessCheck(10, "structure", { guide: "fail" });
  await analyzeOn(11);
  // As a passed re-check of the page leaves the action.
  await db
    .update(growthActions)
    .set({ status: "done", doneAt: day(12), problemResolvedAt: day(12) });

  await readinessCheck(14, "structure", { other: "pass" });

  expect(await analyzeOn(15)).toEqual({ [readinessKey("structure")]: "done" });
});
