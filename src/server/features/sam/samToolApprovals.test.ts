import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  aiPrompts,
  aiTrackers,
  growthActions,
  projects,
  rankTrackingConfigs,
  rankTrackingKeywords,
} from "@/db/schema";
import { actionValues } from "@/server/features/growth-actions/services/growthActionTestSupport";
import { describeToolApproval } from "./samToolApprovals";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    AUTH_MODE: "local_noauth",
    // Lets the website audit's estimate include its AI visibility part.
    DATAFORSEO_API_KEY: "key",
    OPENROUTER_API_KEY: "key",
  },
  waitUntil: () => {},
}));
vi.mock("@/db", () => ({ db: testDb.db }));

const TRACKER_ID = "8b3f1c9e-6f0f-4e55-9a39-2f4a3f1d7c10";

const describeCall = (
  toolName: Parameters<typeof describeToolApproval>[0]["toolName"],
  input: Record<string, unknown>,
) =>
  describeToolApproval({
    toolName,
    input,
    projectId: "project",
    organizationId: "organization",
    userId: "user",
    userEmail: "user@example.com",
  });

describe("describeToolApproval", () => {
  beforeAll(async () => {
    await testDb.seedProject();
    await testDb.db.insert(projects).values({
      id: "other",
      organizationId: "organization",
      name: "Other",
    });
    await testDb.db
      .insert(growthActions)
      .values([
        actionValues("own", { status: "open" }),
        actionValues("secret", { status: "open", projectId: "other" }),
      ]);
    await testDb.db.insert(aiTrackers).values({
      id: "other-tracker",
      projectId: "other",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    await testDb.db.insert(aiPrompts).values({
      id: "secret-prompt",
      trackerId: "other-tracker",
      topic: "Tools",
      text: "Secret prompt",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    await testDb.db.insert(rankTrackingConfigs).values({
      id: TRACKER_ID,
      projectId: "project",
      domain: "openseo.so",
      serpDepth: 40,
    });
    await testDb.db.insert(rankTrackingKeywords).values({
      id: "keyword",
      configId: TRACKER_ID,
      keyword: "seo tools",
    });
  });

  it("blocks a call whose current estimate is above its cap", async () => {
    const run = (maxCostCredits: number) =>
      describeCall("run_rank_tracker", {
        trackerId: TRACKER_ID,
        maxCostCredits,
      });

    expect((await run(1)).blocked).toBe(
      "The estimate changed. Review the new cost before starting.",
    );
    expect((await run(10_000)).blocked).toBeNull();
  });

  it("prices a website audit as the sum of its fixed parts and blocks it over the cap", async () => {
    const run = (maxCostUsd: number) =>
      describeCall("start_website_audit", { maxCostUsd });
    const estimate = await run(1_000);
    const parts = estimate.items.filter((item) => item.includes(": $"));

    expect(estimate.effect).toContain(
      "checks 5 prompts once in ChatGPT, Google AI Overviews, Google AI Mode",
    );
    expect(parts.some((item) => item.startsWith("AI answers:"))).toBe(true);
    expect(
      estimate.items.filter((item) => item.endsWith(", billed as used")),
    ).toHaveLength(2);
    expect(estimate.costUsd).toBeCloseTo(
      parts.reduce((sum, item) => sum + Number(item.split(": $")[1]), 0),
      3,
    );
    expect(estimate.blocked).toBeNull();
    expect((await run(0)).blocked).toBe(
      "The estimate changed. Review the new cost before starting.",
    );
  });

  it("ignores a projectId in the input", async () => {
    const { items } = await describeCall("update_action", {
      projectId: "other",
      actionIds: ["own", "secret"],
      status: "done",
    });

    expect(items).toEqual(["own"]);
  });

  it("names each target an update adds", async () => {
    const { effect, items } = await describeCall("update_action", {
      actionId: "own",
      patch: {
        targets: [
          { kind: "page", url: "https://openseo.so/pricing" },
          { kind: "keyword", keyword: "seo tools" },
        ],
      },
    });

    expect(effect).toBe("Changes 1 action: targets.");
    expect(items).toEqual([
      "own",
      "New target: https://openseo.so/pricing",
      "New target: seo tools",
    ]);
  });

  it("refuses a target prompt of another project", async () => {
    await expect(
      describeCall("update_action", {
        actionId: "own",
        patch: { targets: [{ kind: "prompt", promptId: "secret-prompt" }] },
      }),
    ).rejects.toThrow("Prompt not found.");
  });
});
