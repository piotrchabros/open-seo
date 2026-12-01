import { beforeEach, expect, it, vi } from "vitest";
import { growthJobs } from "@/db/schema";
import { customer } from "@/server/features/ai-visibility/services/aiVisibilityTestFixtures";
import { saveTracker } from "@/server/features/ai-visibility/services/aiVisibilitySetup";
import { PromptIntelligenceService } from "./PromptIntelligenceService";

const { testDb, createWorkflow, getWorkflow } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    createWorkflow: vi.fn<(options: { id: string }) => Promise<void>>(),
    getWorkflow: vi.fn<
      (id: string) => Promise<{
        status: () => Promise<{ status: string }>;
        terminate: () => Promise<void>;
      }>
    >(),
  };
});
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
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));
// Self-hosted with a model key, so only a live job can refuse a start.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

beforeEach(async () => {
  createWorkflow.mockResolvedValue();
  // The workflow crashed: it stopped without settling its growth_jobs row.
  getWorkflow.mockResolvedValue({
    status: async () => ({ status: "errored" }),
    terminate: async () => {},
  });
  await testDb.seedProject();
});

it("a crashed rating job does not block re-rating", async () => {
  await saveTracker(
    { projectId: "project", prompts: [{ text: "Which SEO tools?" }] },
    customer,
  );
  expect(createWorkflow).toHaveBeenCalledTimes(1);
  // Past the startup grace, still inside the one-hour live window.
  await testDb.db
    .update(growthJobs)
    .set({ createdAt: new Date(Date.now() - 5 * 60_000).toISOString() });

  await expect(
    PromptIntelligenceService.rateAwaitingPrompts(
      { projectId: "project" },
      customer,
    ),
  ).resolves.toEqual({ started: true, retryAfter: null });
  expect(createWorkflow).toHaveBeenCalledTimes(2);
});
