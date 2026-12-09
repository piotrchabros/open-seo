import { beforeEach, describe, expect, it, vi } from "vitest";
import { monitorRuns, monitorSchedules, monitoringProfiles } from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import { runScheduledMonitoring } from "./scheduledMonitoring";

const { testDb, billing, hosted, perRun } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    billing: {
      customerHasPaidPlan: vi.fn(),
      getOrCreateOrganizationCustomer: vi.fn(),
      reserveUsageCredits: vi.fn(),
      finalizeHold: vi.fn(),
    },
    hosted: vi.fn(),
    perRun: vi.fn(),
  };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  executeInBatches: async (
    items: unknown[],
    build: (tx: unknown, item: unknown) => Promise<unknown>,
  ) => {
    for (const item of items) await build(testDb.db, item);
  },
}));
vi.mock("@/server/billing/subscription", () => billing);
vi.mock("@/server/lib/runtime-env", () => ({ isHostedServerAuthMode: hosted }));
vi.mock("./MonitoringCostService", () => ({
  MonitoringCostService: { perRun },
}));

const create = vi.fn();
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only create is exercised by these tests
const env = { MONITOR_RUN_WORKFLOW: { create } } as unknown as Env;
const NOW = new Date().toISOString();

async function seed(limit: number | null = null) {
  await testDb.db.insert(monitoringProfiles).values({
    projectId: "project",
    enabled: true,
    preset: "agency",
    monthlyCreditLimit: limit,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await testDb.db.insert(monitorSchedules).values({
    id: "backlinks",
    projectId: "project",
    monitor: "backlinks",
    enabled: true,
    frequency: "weekly",
    nextCheckAt: new Date(Date.now() - 60_000).toISOString(),
  });
}

const runs = () => testDb.db.select().from(monitorRuns);
const skipReason = async () =>
  (await testDb.db.select().from(monitorSchedules))[0]?.lastSkipReason;

beforeEach(async () => {
  await testDb.seedProject();
  hosted.mockResolvedValue(true);
  perRun.mockResolvedValue({ credits: 100, usd: 0 });
  billing.customerHasPaidPlan.mockResolvedValue(true);
  billing.getOrCreateOrganizationCustomer.mockResolvedValue({ id: "org" });
  billing.reserveUsageCredits.mockResolvedValue({
    holds: [
      {
        lockId: "lock",
        featureId: "f",
        estimatedCredits: 100,
        callIndexes: [0],
      },
    ],
    refusedCalls: [],
  });
});

describe("runScheduledMonitoring", () => {
  it("starts a due run once; a second tick claims nothing", async () => {
    await seed();
    await runScheduledMonitoring(env);
    await runScheduledMonitoring(env);
    expect(create).toHaveBeenCalledTimes(1);
    expect(await runs()).toHaveLength(1);
  });

  it("holds at least one credit when a paid run is priced at zero", async () => {
    await seed();
    perRun.mockResolvedValue({ credits: 0, usd: 0 });
    await runScheduledMonitoring(env);
    expect(billing.reserveUsageCredits).toHaveBeenCalledWith(
      expect.objectContaining({ callCredits: [1] }),
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("skips a run over the project's monthly limit", async () => {
    await seed(50);
    await runScheduledMonitoring(env);
    expect(await skipReason()).toBe("project_limit");
    expect(billing.reserveUsageCredits).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("skips paid monitors for hosted organizations without a paid plan", async () => {
    await seed();
    billing.customerHasPaidPlan.mockResolvedValue(false);
    await runScheduledMonitoring(env);
    expect(await skipReason()).toBe("plan_required");
    expect(create).not.toHaveBeenCalled();
  });

  it("skips the run without a provider call when the credit hold is refused", async () => {
    await seed();
    billing.reserveUsageCredits.mockRejectedValue(
      new AppError("INSUFFICIENT_CREDITS"),
    );
    await runScheduledMonitoring(env);
    expect(await skipReason()).toBe("insufficient_credits");
    expect(create).not.toHaveBeenCalled();
  });
});
