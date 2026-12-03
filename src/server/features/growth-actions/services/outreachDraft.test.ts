import { beforeEach, expect, it, vi } from "vitest";
import { growthActions } from "@/db/schema";
import type * as Subscription from "@/server/billing/subscription";
import { GrowthActionService } from "./GrowthActionService";
import { actionValues } from "./growthActionTestSupport";

type GenerateTextCall = {
  onStepFinish: (step: { providerMetadata: unknown }) => Promise<void>;
};

const { testDb, generateText, isHostedServerAuthMode, billed } =
  await vi.hoisted(async () => {
    const { createTestDb } = await import("@/db/testDb");
    return {
      testDb: await createTestDb(),
      generateText:
        vi.fn<(call: GenerateTextCall) => Promise<{ output: unknown }>>(),
      isHostedServerAuthMode: vi.fn<() => Promise<boolean>>(),
      billed: vi.fn<(spend: { costUsd: number }) => void>(),
    };
  });
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Self-hosted by default, so the credit gate is a no-op.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode,
  getOptionalEnvValue: async () => undefined,
}));
// Only the hosted test reaches these.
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
  buildChatAgentModel: vi.fn(),
}));

beforeEach(async () => {
  await testDb.seedProject();
  isHostedServerAuthMode.mockResolvedValue(false);
  // The real SDK swallows what onStepFinish throws.
  generateText.mockImplementation(async ({ onStepFinish }) => {
    await onStepFinish({
      providerMetadata: { openrouter: { usage: {} } },
    }).catch(() => {});
    return { output: { draft: " Hello " } };
  });
});

const read = () =>
  GrowthActionService.readAction({ projectId: "project", actionId: "own" });
const generate = (maxCostUsd: number) =>
  GrowthActionService.generateOutreachDraft({
    customer: {
      organizationId: "organization",
      projectId: "project",
      userId: "user",
      userEmail: "user@example.com",
    },
    actionId: "own",
    maxCostUsd,
  });
const seedAction = () =>
  testDb.db
    .insert(growthActions)
    .values(actionValues("own", { type: "outreach", status: "open" }));

it("calls the model only when maxCostUsd covers the estimate, and saves the draft", async () => {
  await seedAction();
  const costUsd = (await read()).outreachDraftEstimate?.costUsd ?? 0;

  await expect(generate(costUsd - 0.0001)).rejects.toMatchObject({
    code: "VALIDATION_ERROR",
  });
  expect(generateText).not.toHaveBeenCalled();

  await generate(costUsd);
  expect(generateText).toHaveBeenCalledOnce();
  expect((await read()).draftMarkdown).toBe("Hello");
});

it("bills the estimate on hosted when OpenRouter reports no cost", async () => {
  isHostedServerAuthMode.mockResolvedValue(true);
  await seedAction();
  const costUsd = (await read()).outreachDraftEstimate?.costUsd ?? 0;

  await generate(costUsd);

  expect(billed.mock.calls.map(([spend]) => spend.costUsd)).toEqual([costUsd]);
  expect((await read()).draftMarkdown).toBe("Hello");
});
