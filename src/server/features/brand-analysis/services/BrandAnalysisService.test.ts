import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import type * as Ai from "ai";
import { APICallError } from "ai";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { configuration } from "@/server/features/ai-visibility/services/aiVisibilityTestFixtures";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { BrandAnalysisService } from "./BrandAnalysisService";
import { runBrandAnalysisJob } from "./brandAnalysisJob";

const { testDb, createWorkflow, getWorkflow, generateText } = await vi.hoisted(
  async () => {
    const { createTestDb } = await import("@/db/testDb");
    return {
      testDb: await createTestDb(),
      createWorkflow:
        vi.fn<
          (options: { id: string; params: GrowthJobParams }) => Promise<void>
        >(),
      getWorkflow: vi.fn<
        (id: string) => Promise<{
          status: () => Promise<{ status: string }>;
          terminate: () => Promise<void>;
        }>
      >(),
      generateText: vi.fn(),
    };
  },
);
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: createWorkflow, get: getWorkflow },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Self-hosted, so the allowance and credit gates are no-ops and only the
// active-run index can refuse a second start.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  generateText,
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));
vi.mock("@/server/lib/chatAgent", () => ({
  requireOpenRouterCostUsd: async () => 0,
}));

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;
const createdAt = "2026-10-01T12:00:00.000Z";
const input = {
  customer: {
    userId: "user",
    userEmail: "user@example.com",
    organizationId: "organization",
    projectId: "project",
  },
  from: "2026-10-01",
  to: "2026-10-01",
};

beforeEach(async () => {
  // A live workflow, so the active run is a real blocker.
  getWorkflow.mockResolvedValue({
    status: async () => ({ status: "running" }),
    terminate: async () => {},
  });
  await testDb.seedProject();
  // One answer where a rival is named and the project is not: a gap to explain.
  const config = configuration({ engines: ["chatgpt"], prompts: [] });
  const prompt = {
    id: "prompt-0",
    trackerId: config.tracker.id,
    topic: "General",
    text: "Question?",
    paused: false,
    archived: false,
    createdAt,
  };
  await AiVisibilityRepository.saveConfiguration({
    ...config,
    prompts: [prompt],
  });
  await AiVisibilityRepository.createRun(
    {
      id: "run",
      trackerId: config.tracker.id,
      projectId: "project",
      trigger: "baseline",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt,
    },
    [
      {
        id: "observation-0",
        runId: "run",
        promptId: prompt.id,
        engine: "chatgpt",
        branded: false,
      },
    ],
  );
  await AiVisibilityRepository.persistAnswer({
    observationId: "observation-0",
    values: { status: "completed", answerMarkdown: "Rival 0 is best." },
    sources: [],
    matches: [
      { name: "OpenSEO", domain: "openseo.so", own: true, at: null },
      { name: "Rival 0", domain: "rival0.com", own: false, at: 0 },
    ].map(({ at, ...brand }) => ({
      id: crypto.randomUUID(),
      observationId: "observation-0",
      ...brand,
      mentioned: at !== null,
      cited: false,
      firstMention: at,
    })),
  });
  generateText.mockResolvedValue({
    output: {
      whyLeaderWins: "w",
      whyWeMiss: "m",
      evidenceObservationIds: ["invented"],
      contradictions: [],
    },
    response: { modelId: "m" },
  });
});

it("refuses a second run while one is active and backs every explained gap with answers it sent the model", async () => {
  await BrandAnalysisService.start(input);
  await expect(BrandAnalysisService.start(input)).rejects.toMatchObject({
    code: "CONFLICT",
  });

  const [[{ params }]] = createWorkflow.mock.calls;
  await runBrandAnalysisJob(params, step);

  const { topics } = await BrandAnalysisService.get({
    projectId: "project",
    organizationId: "organization",
  });
  const evidence = await BrandAnalysisService.getEvidence(
    "project",
    topics[0].id,
  );
  expect(evidence.map((answer) => answer.observationId)).toEqual([
    "observation-0",
  ]);
});

it("a run whose workflow died before its fail step no longer blocks a new analysis", async () => {
  await BrandAnalysisService.start(input);
  getWorkflow.mockResolvedValue({
    status: async () => ({ status: "errored" }),
    terminate: async () => {},
  });
  const second = await BrandAnalysisService.start(input);

  const { runs } = await BrandAnalysisService.get({
    projectId: "project",
    organizationId: "organization",
  });
  expect(runs).toHaveLength(2);
  expect(runs[0]).toMatchObject({ id: second.runId, status: "queued" });
  expect(runs[1].status).toBe("failed");
});

it("records the consistency audit as skipped when the project has no context to compare against", async () => {
  const tracker = await AiVisibilityRepository.getTracker("project");
  await AiVisibilityRepository.createRun(
    {
      id: "run-own",
      trackerId: tracker?.id ?? "",
      projectId: "project",
      trigger: "baseline",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt,
    },
    [
      {
        id: "observation-own",
        runId: "run-own",
        promptId: "prompt-0",
        engine: "chatgpt",
        branded: false,
      },
    ],
  );
  await AiVisibilityRepository.persistAnswer({
    observationId: "observation-own",
    values: { status: "completed", answerMarkdown: "OpenSEO is great." },
    sources: [],
    matches: [
      {
        id: crypto.randomUUID(),
        observationId: "observation-own",
        name: "OpenSEO",
        domain: "openseo.so",
        own: true,
        mentioned: true,
        cited: false,
        firstMention: 0,
      },
    ],
  });
  await BrandAnalysisService.start(input);
  const [[{ params }]] = createWorkflow.mock.calls;
  await runBrandAnalysisJob(params, step);

  const view = await BrandAnalysisService.get({
    projectId: "project",
    organizationId: "organization",
  });
  expect(view.brandMentioned).toBe(true);
  expect(view.run?.consistencyAudited).toBe(false);
});

it("a failed run says why", async () => {
  generateText.mockRejectedValue(
    new APICallError({
      message: "No auth credentials found",
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
    }),
  );
  await BrandAnalysisService.start(input);
  const [[{ params }]] = createWorkflow.mock.calls;
  await expect(runBrandAnalysisJob(params, step)).rejects.toThrow();

  const view = await BrandAnalysisService.get({
    projectId: "project",
    organizationId: "organization",
  });
  expect(view.run).toMatchObject({
    status: "failed",
    error: "OPENROUTER_AUTH_FAILED",
  });
  expect(view.topics).toEqual([]);
});
