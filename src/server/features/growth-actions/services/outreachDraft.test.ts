import { beforeEach, expect, it, vi } from "vitest";
import { growthActions } from "@/db/schema";
import { GrowthActionService } from "./GrowthActionService";
import { actionValues } from "./growthActionTestSupport";

const { testDb, generateText } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb(), generateText: vi.fn() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Self-hosted, so the credit gate is a no-op.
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
  buildChatAgentModel: vi.fn(),
}));

beforeEach(async () => {
  await testDb.seedProject();
  generateText.mockResolvedValue({ output: { draft: " Hello " } });
});

it("calls the model only when maxCostUsd covers the estimate, and saves the draft", async () => {
  await testDb.db
    .insert(growthActions)
    .values(actionValues("own", { type: "outreach", status: "open" }));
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
  const costUsd = (await read()).outreachDraftEstimate?.costUsd ?? 0;

  await expect(generate(costUsd - 0.0001)).rejects.toMatchObject({
    code: "VALIDATION_ERROR",
  });
  expect(generateText).not.toHaveBeenCalled();

  await generate(costUsd);
  expect(generateText).toHaveBeenCalledOnce();
  expect((await read()).draftMarkdown).toBe("Hello");
});
