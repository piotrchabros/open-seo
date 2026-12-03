import { beforeAll, describe, expect, it, vi } from "vitest";
import {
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
  env: { DATABASE_PROVIDER: "d1", AUTH_MODE: "local_noauth" },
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

  it("ignores a projectId in the input", async () => {
    const { items } = await describeCall("update_action", {
      projectId: "other",
      actionIds: ["own", "secret"],
      status: "done",
    });

    expect(items).toEqual(["own"]);
  });
});
