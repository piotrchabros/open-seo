import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { configuration } from "@/server/features/ai-visibility/services/aiVisibilityTestFixtures";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { BrandAnalysisService } from "./BrandAnalysisService";
import { runBrandAnalysisJob } from "./brandAnalysisJob";

const { testDb, createWorkflow, generateText } = await vi.hoisted(async () => {
  const { createAiVisibilityTestDb } =
    await import("@/server/features/ai-visibility/aiVisibilityTestDb");
  return {
    testDb: await createAiVisibilityTestDb(),
    createWorkflow:
      vi.fn<
        (options: { id: string; params: GrowthJobParams }) => Promise<void>
      >(),
    generateText: vi.fn(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: createWorkflow },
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
vi.mock("ai", () => ({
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

const createdAt = "2026-10-01T12:00:00.000Z";

beforeEach(async () => {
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
      evidenceObservationIds: ["observation-0", "invented"],
      contradictions: [],
    },
    response: { modelId: "m" },
  });
});

it("refuses a second run while one is active and keeps only evidence ids it sent the model", async () => {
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
  await BrandAnalysisService.start(input);
  await expect(BrandAnalysisService.start(input)).rejects.toMatchObject({
    code: "CONFLICT",
  });

  const [[{ params }]] = createWorkflow.mock.calls;
  const step = {
    do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
  } as unknown as WorkflowStep;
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
