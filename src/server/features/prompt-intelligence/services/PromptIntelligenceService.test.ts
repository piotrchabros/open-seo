import { beforeEach, describe, expect, it, vi } from "vitest";
import { customer } from "@/server/features/ai-visibility/services/aiVisibilityTestFixtures";
import { saveTracker } from "@/server/features/ai-visibility/services/aiVisibilitySetup";
import { AppError } from "@/server/lib/errors";
import { PromptClassificationRepository } from "../repositories/PromptClassificationRepository";
import { PromptIntelligenceService } from "./PromptIntelligenceService";

const { testDb } = await vi.hoisted(async () => {
  const { createAiVisibilityTestDb } =
    await import("@/server/features/ai-visibility/aiVisibilityTestDb");
  return { testDb: await createAiVisibilityTestDb() };
});
// No OpenRouter key, so saving prompts starts no classification job.
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));

const projectId = "project";
const query = {
  projectId,
  archived: false,
  from: "2026-01-01",
  to: "2026-12-31",
} as const;

const rating = (promptId: string, priority: number) => ({
  promptId,
  priority,
  health: "healthy" as const,
  fit: "fits" as const,
  funnelStage: "awareness" as const,
  classifiedAt: new Date().toISOString(),
});

async function activePrompts() {
  const { prompts } =
    await PromptIntelligenceService.getPromptIntelligence(query);
  return prompts;
}

describe("prompt intelligence", () => {
  beforeEach(async () => {
    await testDb.seedProject();
    await saveTracker(
      {
        projectId,
        prompts: [{ text: "Which SEO tools?" }, { text: "Is OpenSEO good?" }],
      },
      customer,
    );
  });

  it("keeps a user's priority through re-rating and a prompt text edit", async () => {
    const [first, second] = await activePrompts();
    await PromptClassificationRepository.upsertAiClassifications([
      rating(first.promptId, 2),
      rating(second.promptId, 2),
    ]);

    await PromptIntelligenceService.overrideClassification({
      projectId,
      promptId: first.promptId,
      priority: 5,
    });
    await PromptClassificationRepository.upsertAiClassifications([
      rating(first.promptId, 1),
    ]);
    expect(
      (await activePrompts()).find((p) => p.promptId === first.promptId),
    ).toMatchObject({
      classification: { priority: 5, prioritySource: "user" },
    });

    await saveTracker(
      { projectId, prompts: [{ id: first.promptId, text: "Best SEO tools?" }] },
      customer,
    );
    expect(
      (await activePrompts()).find((p) => p.text === "Best SEO tools?"),
    ).toMatchObject({
      classification: { priority: 5, prioritySource: "user" },
    });
  });

  it("refuses to delete a prompt that is not archived", async () => {
    const [prompt] = await activePrompts();
    await expect(
      PromptIntelligenceService.bulkAction(
        { projectId, promptIds: [prompt.promptId], action: "delete" },
        customer,
      ),
    ).rejects.toSatisfy(
      (error) => error instanceof AppError && error.code === "VALIDATION_ERROR",
    );
  });
});
