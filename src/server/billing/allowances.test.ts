import { beforeEach, expect, it, vi } from "vitest";
import { claimAllowance, releaseAllowance } from "./allowances";

const { testDb } = await vi.hoisted(async () => {
  const { createAiVisibilityTestDb } =
    await import("@/server/features/ai-visibility/aiVisibilityTestDb");
  return { testDb: await createAiVisibilityTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Hosted billing: limits apply and claims are written.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => true,
}));
// No paid plan, so the base readiness_url limit of 5 applies.
vi.mock("./subscription", () => ({ getPaidPlanId: async () => null }));

beforeEach(() => testDb.seedProject());

const claim = (...subjectIds: string[]) =>
  claimAllowance({
    organizationId: "organization",
    allowance: "readiness_url",
    subjectIds,
  });

it("admits one of two concurrent claims at the limit, and a release frees the slot", async () => {
  await claim("a", "b", "c", "d");

  const results = await Promise.allSettled([claim("e"), claim("f")]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")).toMatchObject({
    reason: { code: "ALLOWANCE_EXHAUSTED" },
  });

  await releaseAllowance({
    organizationId: "organization",
    allowance: "readiness_url",
    subjectId: "a",
  });
  await expect(claim("g")).resolves.toBeUndefined();
});
