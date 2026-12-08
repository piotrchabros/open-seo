import { expect, it, vi } from "vitest";
import { monitorSchedules } from "@/db/schema";
import { currentHealth } from "./healthScore";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));

it("leaves out areas still waiting for their first measurement", async () => {
  await testDb.seedProject();
  const schedule = {
    projectId: "project",
    enabled: true,
    frequency: "weekly" as const,
  };
  await testDb.db.insert(monitorSchedules).values([
    {
      ...schedule,
      id: "indexation",
      monitor: "indexation",
      lastSuccessAt: "2026-12-01T03:00:00.000Z",
    },
    { ...schedule, id: "backlinks", monitor: "backlinks" },
  ]);

  const health = await currentHealth("project");

  expect(health.areas).toEqual({ technical: 100 });
});
