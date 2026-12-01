/* eslint-disable max-lines -- one suite for the results service, sharing its seeding helpers */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import type { RunRow } from "../repositories/AiVisibilityRepository";
import { aiPageResultsSchema } from "@/types/schemas/ai-visibility";
import {
  loadAiAnswer,
  loadAiPageResults,
  loadAiResults,
  loadAiSources,
} from "./aiVisibilityResults";
import { configuration, customer } from "./aiVisibilityTestFixtures";
import {
  estimateAiSourceMetrics,
  loadAiSourceMetrics,
} from "./aiSourceMetrics";
import { exportAiData } from "./aiVisibilityExport";
import { AppError } from "@/server/lib/errors";
import { getTrendObservations } from "../repositories/aiVisibilityTrendRepository";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
const r2Put = vi.hoisted(() => vi.fn<(key: string, body: string) => void>());
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1", R2: { put: r2Put } },
}));
const client = vi.hoisted(() => ({
  backlinks: { bulkRanks: vi.fn() },
  domain: { bulkTrafficEstimation: vi.fn() },
}));
vi.mock("@/server/lib/dataforseo/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createDataforseoClient: () => client,
}));
vi.mock("@/server/lib/provider-access", () => ({
  hasDataforseoAccess: async () => true,
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const projectId = "project";
const own = { name: "OpenSEO", domain: "openseo.so", own: true };
const rival = { name: "Ahrefs", domain: "ahrefs.com", own: false };
type Answer = {
  markdown?: string | null;
  /** The stored error of a failed answer. */
  failed?: string;
  mentioned?: string[];
  cited?: string[];
  sources?: string[];
};

/** One run of the given answers, each on its own prompt. */
async function seedRun(
  trigger: RunRow["trigger"],
  answers: Answer[],
  createdAt = "2026-09-05T12:00:00.000Z",
) {
  const config =
    (await repo.getConfiguration(projectId)) ??
    configuration({ engines: ["chatgpt"], prompts: [] });
  const prompts = answers.map((_, index) => ({
    id: `prompt-${index}`,
    trackerId: config.tracker.id,
    topic: "General",
    text: `Question ${index}?`,
    paused: false,
    archived: false,
    createdAt,
  }));
  await repo.saveConfiguration({ ...config, prompts });
  const runId = `${trigger}-${createdAt}`;
  await repo.createRun(
    {
      id: runId,
      trackerId: config.tracker.id,
      projectId,
      trigger,
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt,
    },
    prompts.map((prompt) => ({
      id: `${runId}:${prompt.id}`,
      runId,
      promptId: prompt.id,
      engine: "chatgpt",
      branded: false,
    })),
  );
  for (const [index, answer] of answers.entries()) {
    const id = `${runId}:prompt-${index}`;
    await repo.persistAnswer({
      observationId: id,
      values: answer.failed
        ? { status: "failed", error: answer.failed }
        : { status: "completed", answerMarkdown: answer.markdown ?? null },
      sources: (answer.sources ?? []).map((url, position) => ({
        id: crypto.randomUUID(),
        observationId: id,
        url,
        domain: new URL(url).hostname,
        title: null,
        position: position + 1,
      })),
      matches: answer.failed
        ? []
        : [own, rival].map((brand) => {
            const mentioned = !!answer.mentioned?.includes(brand.name);
            return {
              id: crypto.randomUUID(),
              observationId: id,
              ...brand,
              mentioned,
              cited: !!answer.cited?.includes(brand.name),
              firstMention: mentioned
                ? (answer.markdown?.indexOf(brand.name) ?? null)
                : null,
            };
          }),
    });
  }
  return runId;
}

/** One scheduled run a day from 1 Jan 2026, each with the same answer. */
async function seedDailyRuns(count: number, answer: Answer) {
  for (let day = 1; day <= count; day++)
    await seedRun(
      "scheduled",
      [answer],
      new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
    );
}

const query = { projectId, branded: "all" as const, limit: 25 };

beforeEach(async () => {
  await testDb.seedProject();
  client.backlinks.bulkRanks.mockImplementation(
    async ({ targets }: { targets: string[] }) =>
      targets.map((target) => ({ target, rank: 50 })),
  );
  client.domain.bulkTrafficEstimation.mockImplementation(
    async ({ targets }: { targets: string[] }) =>
      targets.map((target) => ({
        target,
        metrics: { organic: { etv: 1200.4 } },
      })),
  );
});

describe("AI visibility results", () => {
  it("rates brands over answered collections only; empty and failed ones are coverage", async () => {
    await seedRun("baseline", [
      { markdown: "OpenSEO and Ahrefs", mentioned: ["OpenSEO", "Ahrefs"] },
      { markdown: "Ahrefs", mentioned: ["Ahrefs"], cited: ["OpenSEO"] },
      { markdown: null },
      { failed: "UPSTREAM_UNAVAILABLE" },
    ]);

    const results = await loadAiResults({
      ...query,
      includeHistory: false,
      competitorGap: false,
    });

    expect(results.coverage).toEqual({
      expected: 4,
      completed: 2,
      noAnswer: 1,
      failed: 1,
      pending: 0,
    });
    expect(results.summaries).toMatchObject([
      {
        domain: "openseo.so",
        answers: 2,
        mentions: 1,
        citations: 1,
        positionTotal: 1,
        positionCount: 1,
      },
      // Second in the first answer, first in the second: average 1.5.
      { domain: "ahrefs.com", answers: 2, mentions: 2, positionTotal: 3 },
    ]);
  });

  it("never shows the raw text stored by an older answer", async () => {
    await seedRun("baseline", [
      { failed: "Internal SE Server Error." },
      { failed: "DataForSEO returned an answer we could not read." },
      {
        failed:
          "Our data provider hasn't returned this answer yet. You'll only be charged credits if we get it, and the answer will appear here.",
      },
    ]);

    const results = await loadAiResults({
      ...query,
      includeHistory: false,
      competitorGap: false,
    });

    expect(results.rows.map((row) => row.error)).toEqual([
      "UPSTREAM_UNAVAILABLE",
      "INTERNAL_ERROR",
      "Our data provider hasn't returned this answer yet. You'll only be charged credits if we get it, and the answer will appear here.",
    ]);
  });

  it("reads the latest scheduled run by default, not a newer manual check", async () => {
    const baseline = await seedRun("baseline", [{ markdown: "x" }]);
    await seedRun("manual", [{ markdown: "y" }], "2026-09-06T12:00:00.000Z");
    const results = await loadAiResults({
      ...query,
      includeHistory: false,
      competitorGap: false,
    });
    expect(results.runId).toBe(baseline);
  });

  it("falls back to the latest manual check when no baseline or scheduled run exists", async () => {
    const manual = await seedRun("manual", [{ markdown: "y" }]);
    const results = await loadAiResults({
      ...query,
      includeHistory: false,
      competitorGap: false,
    });
    expect(results.runId).toBe(manual);
  });

  it("credits a Google redirect citation to the page it names, never to google.com", async () => {
    await seedRun("baseline", [
      {
        markdown: "a",
        sources: [
          "https://www.google.com/url?q=https://ahrefs.com/blog",
          "https://www.google.com/goto?url=CAES",
        ],
      },
    ]);
    const sources = await loadAiSources({
      ...query,
      includeHistory: false,
      competitorGap: false,
      groupBy: "domain",
      ownership: "all",
    });
    expect(sources.rows.map((row) => row.domain)).toEqual(["ahrefs.com"]);
  });

  it("gives the app a run's every answer in one read, past the MCP page size", async () => {
    await seedRun(
      "baseline",
      Array.from({ length: 51 }, () => ({ markdown: "x" })),
    );
    // Parsed as the server function parses it, so a default page size shows.
    const input = aiPageResultsSchema.parse({
      projectId: crypto.randomUUID(),
      branded: "all",
    });
    const results = await loadAiPageResults({ ...input, projectId });
    expect(results.rows).toHaveLength(51);
  });

  it("finds competitor gaps: a competitor appears where the brand is neither named nor cited", async () => {
    await seedRun("baseline", [
      { markdown: "Ahrefs", mentioned: ["Ahrefs"] },
      { markdown: "Ahrefs, OpenSEO", mentioned: ["Ahrefs", "OpenSEO"] },
      { markdown: "Something else" },
    ]);
    const results = await loadAiResults({
      ...query,
      includeHistory: false,
      competitorGap: true,
    });
    expect(results.rows.map((row) => row.prompt)).toEqual(["Question 0?"]);
  });

  it("groups cited pages by owner across answers", async () => {
    await seedRun("baseline", [
      {
        markdown: "a",
        sources: ["https://openseo.so/pricing", "https://ahrefs.com/blog"],
      },
      { markdown: "b", sources: ["https://openseo.so/pricing"] },
      { markdown: null, sources: ["https://example.com/ignored"] },
    ]);
    const sources = await loadAiSources({
      ...query,
      includeHistory: false,
      competitorGap: false,
      groupBy: "url",
      ownership: "all",
    });
    expect(sources.rows).toMatchObject([
      {
        url: "https://openseo.so/pricing",
        ownership: "own",
        answerCount: 2,
        promptIds: ["prompt-0", "prompt-1"],
      },
      { url: "https://ahrefs.com/blog", ownership: "competitor" },
    ]);
  });

  it("searches sources before paging so the total reflects the filter", async () => {
    await seedRun("baseline", [
      {
        markdown: "a",
        sources: ["https://openseo.so/pricing", "https://ahrefs.com/blog"],
      },
    ]);
    const sources = await loadAiSources({
      ...query,
      includeHistory: false,
      competitorGap: false,
      groupBy: "url",
      ownership: "all",
      search: "AHREFS",
      limit: 1,
    });
    expect(sources.totalCount).toBe(1);
    expect(sources.rows).toMatchObject([{ url: "https://ahrefs.com/blog" }]);
  });

  it("counts a period's citations across every run, past 50 runs", async () => {
    await seedDailyRuns(51, {
      markdown: "a",
      sources: ["https://openseo.so/pricing"],
    });
    const sources = await loadAiSources({
      ...query,
      includeHistory: false,
      competitorGap: false,
      period: "all",
      groupBy: "url",
      ownership: "all",
    });
    expect(sources.rows).toMatchObject([
      {
        answerCount: 51,
        ownership: "own",
        promptIds: ["prompt-0"],
        engines: [{ engine: "chatgpt", answerCount: 51 }],
      },
    ]);
    expect(sources.truncated).toBe(false);
  });

  it("a dated answers read covers every run newest first and counts past the limit", async () => {
    await seedDailyRuns(51, { markdown: "x" });
    const results = await loadAiPageResults({
      ...aiPageResultsSchema.parse({
        projectId: crypto.randomUUID(),
        branded: "all",
      }),
      projectId,
      from: "2026-01-01",
      to: "2026-03-31",
      limit: 50,
    });
    expect(results.rows).toHaveLength(50);
    expect(results.totalCount).toBe(51);
    expect(results.truncated).toBe(true);
    expect(results.groups[0].date).toBe("2026-02-20");
  });

  it("brand any without sentiment keeps answers that mention no tracked brand", async () => {
    await seedRun(
      "scheduled",
      [
        { markdown: "OpenSEO", mentioned: ["OpenSEO"] },
        { markdown: "Nothing" },
      ],
      "2026-01-05T12:00:00.000Z",
    );
    const read = (brand: string) =>
      loadAiPageResults({
        ...aiPageResultsSchema.parse({
          projectId: crypto.randomUUID(),
          branded: "all",
        }),
        projectId,
        from: "2026-01-01",
        to: "2026-01-31",
        brand,
      });
    expect((await read("any")).totalCount).toBe(2);
    expect((await read("own")).totalCount).toBe(1);
  });

  it("works out where each mentioned brand appears in the open answer", async () => {
    const runId = await seedRun("baseline", [
      { markdown: "Use **OpenSEO**.", mentioned: ["OpenSEO"] },
    ]);
    const answer = await loadAiAnswer({
      projectId,
      observationId: `${runId}:prompt-0`,
    });
    expect(answer.answerText).toBe("Use OpenSEO.");
    expect(answer.mentions).toEqual([
      { domain: "openseo.so", spans: [{ start: 4, end: 11 }] },
    ]);
  });
});

describe("AI visibility trend reads", () => {
  it("reads each answer's own-brand result and whether it was answered", async () => {
    const runId = await seedRun("baseline", [
      { markdown: "OpenSEO", mentioned: ["OpenSEO"], cited: ["Ahrefs"] },
      { markdown: null },
    ]);
    expect(await getTrendObservations([runId])).toMatchObject([
      { promptId: "prompt-0", hasAnswer: 1, mentioned: true, cited: false },
      { promptId: "prompt-1", hasAnswer: 0, mentioned: false, cited: false },
    ]);
  });
});

describe("AI visibility export", () => {
  it("returns an absolute download link, so it opens outside the app", async () => {
    await seedRun("baseline", [
      { markdown: "OpenSEO", mentioned: ["OpenSEO"] },
    ]);
    const { url } = await exportAiData(
      {
        ...query,
        includeHistory: false,
        competitorGap: false,
        format: "csv",
      },
      "https://app.openseo.so",
    );
    expect(url).toMatch(
      /^https:\/\/app\.openseo\.so\/api\/ai-visibility\/download\?projectId=project&exportId=/,
    );
  });

  it("writes each answer with its own mentions and citations", async () => {
    await seedRun("baseline", [
      {
        markdown: "OpenSEO",
        mentioned: ["OpenSEO"],
        sources: ["https://openseo.so/pricing"],
      },
      {
        markdown: "Ahrefs",
        mentioned: ["Ahrefs"],
        sources: ["https://ahrefs.com/blog"],
      },
    ]);
    await exportAiData(
      { ...query, includeHistory: false, competitorGap: false, format: "csv" },
      "https://app.openseo.so",
    );
    const csv = r2Put.mock.calls[0]?.[1];
    expect(csv?.split("\r\n").slice(1)).toEqual([
      expect.stringContaining(
        '"Question 0?","chatgpt","completed","","OpenSEO","https://openseo.so/pricing","OpenSEO"',
      ),
      expect.stringContaining(
        '"Question 1?","chatgpt","completed","","Ahrefs","https://ahrefs.com/blog","Ahrefs"',
      ),
    ]);
  });
});

describe("AI source Visits & DR", () => {
  const sources = {
    ...query,
    includeHistory: false,
    competitorGap: false,
    period: "all" as const,
    groupBy: "domain" as const,
    ownership: "all" as const,
  };
  const metrics = { ...sources, maxCostUsd: 1 };

  it("the sources read joins cached Visits & DR and never calls DataForSEO", async () => {
    await seedRun("baseline", [
      {
        markdown: "a",
        sources: ["https://openseo.so/pricing", "https://www.ahrefs.com/blog"],
      },
    ]);

    const before = await loadAiSources(sources);
    expect(before.rows).toHaveLength(2);
    for (const row of before.rows) {
      expect(row.domainRating ?? null).toBeNull();
      expect(row.monthlyVisits ?? null).toBeNull();
    }

    const estimate = await estimateAiSourceMetrics(sources);
    await loadAiSourceMetrics(
      { ...metrics, maxCostUsd: estimate.costUsd },
      customer,
    );
    const ranksCalls = client.backlinks.bulkRanks.mock.calls.length;
    const trafficCalls = client.domain.bulkTrafficEstimation.mock.calls.length;

    const after = await loadAiSources(sources);
    expect(after.rows).toHaveLength(2);
    for (const row of after.rows) {
      expect(row).toMatchObject({ domainRating: 50, monthlyVisits: 1200 });
    }
    expect(client.backlinks.bulkRanks).toHaveBeenCalledTimes(ranksCalls);
    expect(client.domain.bulkTrafficEstimation).toHaveBeenCalledTimes(
      trafficCalls,
    );
  });

  it("a load fetches only domains not cached yet", async () => {
    await seedRun("baseline", [
      { markdown: "a", sources: ["https://openseo.so/pricing"] },
    ]);
    await loadAiSourceMetrics(metrics, customer);

    await seedRun(
      "baseline",
      [{ markdown: "b", sources: ["https://www.ahrefs.com/blog"] }],
      "2026-09-06T12:00:00.000Z",
    );
    const estimate = await estimateAiSourceMetrics(sources);
    expect(estimate.uncachedDomainCount).toBe(1);
    await loadAiSourceMetrics(
      { ...metrics, maxCostUsd: estimate.costUsd },
      customer,
    );

    expect(client.backlinks.bulkRanks).toHaveBeenLastCalledWith(
      expect.objectContaining({ targets: ["ahrefs.com"] }),
    );
  });

  it("refuses to load when the cost rose above maxCostUsd", async () => {
    await seedRun("baseline", [
      { markdown: "a", sources: ["https://openseo.so/pricing"] },
    ]);
    const estimate = await estimateAiSourceMetrics(sources);
    expect(estimate.costUsd).toBeGreaterThan(0);

    await expect(
      loadAiSourceMetrics({ ...metrics, maxCostUsd: 0 }, customer),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(client.backlinks.bulkRanks).not.toHaveBeenCalled();
    expect(client.domain.bulkTrafficEstimation).not.toHaveBeenCalled();
  });

  it("a retry after a failed traffic call bills only traffic", async () => {
    await seedRun("baseline", [
      { markdown: "a", sources: ["https://openseo.so/pricing"] },
    ]);
    client.domain.bulkTrafficEstimation.mockRejectedValueOnce(
      new AppError("UPSTREAM_UNAVAILABLE"),
    );
    await expect(loadAiSourceMetrics(metrics, customer)).rejects.toThrow();
    await loadAiSourceMetrics(metrics, customer);

    expect(client.backlinks.bulkRanks).toHaveBeenCalledTimes(1);
    expect(client.domain.bulkTrafficEstimation).toHaveBeenCalledTimes(2);
    const { rows } = await loadAiSources(sources);
    expect(rows[0]).toMatchObject({ domainRating: 50, monthlyVisits: 1200 });
  });
});
