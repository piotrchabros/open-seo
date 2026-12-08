import { beforeEach, expect, it, vi } from "vitest";
import {
  alertIncidents,
  monitorRuns,
  monitorSchedules,
  monitoringProfiles,
  thresholdRules,
} from "@/db/schema";
import { GscTokenError } from "@/server/lib/gscErrors";
import {
  buildPresetRules,
  buildSystemRules,
} from "@/shared/monitoring/presets";
import { RULE_DEFINITIONS } from "@/shared/monitoring/rules";
import { evaluateStoredRun, storeRun } from "../services/evaluateRun";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { collectSearchConsole } from "./searchConsole";

const { testDb, gsc } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb(), gsc: { getPerformance: vi.fn() } };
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
vi.mock(
  "@/server/features/gsc/services/GscService",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    GscService: gsc,
  }),
);

const T = "2026-12-01T03:00:00.000Z";

/** Final days ending 2026-11-28: the newest `current` days, then 7 earlier. */
function days(current: number[], previous: number[]) {
  const rows = [...current, ...previous].map((clicks, i) => ({
    keys: [new Date(Date.UTC(2026, 10, 28 - i)).toISOString().slice(0, 10)],
    clicks,
    impressions: clicks * 10,
    ctr: 0.1,
    position: 5,
  }));
  return { rows };
}
const week = (total: number) => Array.from({ length: 7 }, () => total / 7);

// Baseline run done; the small-business preset's clicks rule (critical 30%,
// warning 15%, minimum 50 clicks) and the system rules.
beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(monitoringProfiles).values({
    projectId: "project",
    enabled: true,
    preset: "small_business",
    createdAt: T,
    updatedAt: T,
  });
  await testDb.db.insert(monitorSchedules).values({
    id: "schedule",
    projectId: "project",
    monitor: "search_console",
    enabled: true,
    frequency: "daily",
    baselineRunId: "baseline",
  });
  const rules = [
    ...buildPresetRules("small_business").filter(
      (r) => r.kind === "gsc_clicks_drop_pct",
    ),
    ...buildSystemRules(),
  ];
  for (const [i, r] of rules.entries()) {
    const def = RULE_DEFINITIONS[r.kind];
    await testDb.db.insert(thresholdRules).values({
      ...r,
      id: `rule-${i}`,
      projectId: "project",
      area: def.area,
      scopeType: def.scopeType,
      comparison: def.comparison,
      operator: def.operator,
      updatedAt: T,
    });
  }
});

async function run(id: string) {
  await testDb.db.insert(monitorRuns).values({
    id,
    projectId: "project",
    monitor: "search_console",
    trigger: "scheduled",
    status: "running",
    startedAt: "2026-12-01T03:00:00.000Z",
  });
  const profile = await MonitoringRepository.getProfile("project");
  const result = await collectSearchConsole({
    projectId: "project",
    organizationId: "organization",
    domain: "openseo.so",
    runId: id,
    startedAt: "2026-12-01T03:00:00.000Z",
    profile,
    assets: [],
    customer: {
      userId: "system",
      userEmail: "s",
      organizationId: "organization",
    },
  });
  await storeRun({ projectId: "project", runId: id, ...result });
  await evaluateStoredRun({ projectId: "project", runId: id, ...result });
}

const openIncidents = async () =>
  (await testDb.db.select().from(alertIncidents))
    .filter((i) => i.status !== "resolved")
    .map((i) => `${i.incidentKey}:${i.severity}`)
    .sort();

it("raises critical when clicks fall from 400 to 260", async () => {
  gsc.getPerformance.mockResolvedValue(days(week(260), week(400)));
  await run("r1");
  expect(await openIncidents()).toEqual([
    "gsc_clicks_drop_pct:project:project:critical",
  ]);
});

it("raises nothing when the previous week has fewer than 7 final days", async () => {
  gsc.getPerformance.mockResolvedValue(days(week(260), [150, 150, 100]));
  await run("r1");
  expect(await openIncidents()).toEqual([]);
});

it("raises source_disconnected on a revoked grant and keeps the open clicks incident", async () => {
  gsc.getPerformance.mockResolvedValueOnce(days(week(260), week(400)));
  await run("r1");
  gsc.getPerformance.mockRejectedValueOnce(new GscTokenError("revoked"));
  await run("r2");
  expect(await openIncidents()).toEqual([
    "gsc_clicks_drop_pct:project:project:critical",
    "source_disconnected:project:gsc:warning",
  ]);
  const [schedule] = await testDb.db.select().from(monitorSchedules);
  expect(schedule?.lastSkipReason).toBe("source_disconnected");
});
