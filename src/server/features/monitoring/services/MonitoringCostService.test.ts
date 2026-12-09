import { expect, it, vi } from "vitest";
import { monitorRuns, monitoredBacklinkDomains } from "@/db/schema";
import { MonitoringCostService } from "./MonitoringCostService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
}));

it("prices the full link fetch of each marked backlink domain", async () => {
  await testDb.seedProject();
  const draft = {
    monitors: [
      {
        type: "backlinks" as const,
        enabled: true,
        frequency: "weekly" as const,
      },
    ],
  };
  const before = await MonitoringCostService.estimate("project", draft);
  await testDb.db.insert(monitorRuns).values({
    id: "run",
    projectId: "project",
    monitor: "backlinks",
    trigger: "manual",
    status: "complete",
    startedAt: "2026-12-01T03:00:00.000Z",
  });
  await testDb.db.insert(monitoredBacklinkDomains).values({
    id: "watched",
    projectId: "project",
    domain: "watched.example",
    mark: "watched",
    backlinksCount: 2500,
    firstSeenRunId: "run",
  });
  const after = await MonitoringCostService.estimate("project", draft);
  expect(after.totalMonthlyUsd).toBeGreaterThan(before.totalMonthlyUsd);
});
