import { beforeEach, expect, it, vi } from "vitest";
import type * as Subscription from "@/server/billing/subscription";
import { writeSummary } from "./analysisText";

const { testDb, generateText, billed } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    generateText: vi.fn(),
    billed: vi.fn<(spend: { costUsd: number }) => void>(),
  };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => true,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/shared/growth-analysis-cost", () => ({
  ANALYSIS_CALL_MAX_USD: 0.015,
}));
vi.mock("@/server/billing/subscription", async (importOriginal) => ({
  ...(await importOriginal<typeof Subscription>()),
  checkUsageCreditsDepleted: async () => ({ depleted: false }),
  holdTaskCredits: async () => ({}),
  releaseTaskCredits: async () => {},
  getUsageCreditsRemaining: async () => ({
    monthlyRemaining: 100,
    topupRemaining: 0,
  }),
  trackUsageCreditSpend: async (spend: { costUsd: number }) => {
    billed(spend);
    return { monthlyCredits: 0, topupCredits: 0 };
  },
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

beforeEach(async () => {
  await testDb.seedProject();
});

it.each([
  ["a reported cost", { cost: 0.01 }, 0.01],
  ["no reported cost, the call bound", {}, 0.015],
])("bills and counts %s on hosted", async (_name, usage, expected) => {
  type Step = { providerMetadata: unknown };
  generateText.mockImplementation(
    async ({
      onStepFinish,
    }: {
      onStepFinish: (step: Step) => Promise<void>;
    }) => {
      // The real SDK swallows what onStepFinish throws.
      await onStepFinish({ providerMetadata: { openrouter: { usage } } }).catch(
        () => {},
      );
      return { output: { summary: "Text" } };
    },
  );
  const onCost = vi.fn<(usd: number) => Promise<void>>();

  const result = await writeSummary({
    customer: {
      organizationId: "organization",
      projectId: "project",
      userId: "user",
      userEmail: "user@example.com",
    },
    projectId: "project",
    onCost,
    summary: "Summary",
    actions: [],
  });

  expect(billed.mock.calls.map(([spend]) => spend.costUsd)).toEqual([expected]);
  expect(onCost.mock.calls).toEqual([[expected]]);
  expect(result).toMatchObject({ costUsd: expected, error: null });
});
