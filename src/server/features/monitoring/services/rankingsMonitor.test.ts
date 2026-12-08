import { beforeEach, expect, it, vi } from "vitest";
import {
  alertIncidents,
  monitorSchedules,
  monitoredAssets,
  monitoringProfiles,
  rankCheckRuns,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingKeywords,
  thresholdRules,
} from "@/db/schema";
import { buildPresetRules } from "@/shared/monitoring/presets";
import { RULE_DEFINITIONS } from "@/shared/monitoring/rules";
import type { MonitorSetting } from "@/types/schemas/monitoring";
import { MonitoringCostService } from "./MonitoringCostService";
import { MonitoringSetupService } from "./MonitoringSetupService";
import { onRankRunCompleted, startPriorityRun } from "./rankingsMonitor";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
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
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  usesBetterAuthServer: async () => false,
}));
vi.mock("@/server/features/growth-actions/services/assignees", () => ({
  listAssignableMembers: async () => [{ userId: "user" }],
}));

const T = "2026-12-01T03:00:00.000Z";
const KW = "kw";

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(rankTrackingConfigs).values({
    id: "config",
    projectId: "project",
    domain: "openseo.so",
    serpDepth: 20,
    scheduleInterval: "weekly",
  });
  await testDb.db
    .insert(rankTrackingKeywords)
    .values({ id: KW, configId: "config", keyword: "seo tool" });
});

/** An enabled profile with a weekly rankings monitor and the preset's rank rules. */
async function enableRankings() {
  await testDb.db.insert(monitoringProfiles).values({
    projectId: "project",
    enabled: true,
    preset: "small_business",
    createdAt: T,
    updatedAt: T,
  });
  await testDb.db.insert(monitorSchedules).values({
    id: "rankings",
    projectId: "project",
    monitor: "rankings",
    enabled: true,
    frequency: "weekly",
  });
  const rules = buildPresetRules("small_business").filter(
    (r) => RULE_DEFINITIONS[r.kind].area === "rankings",
  );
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
}

/** A completed tracker run; a keyword left out of `positions` was not checked. */
async function trackerRun(
  id: string,
  positions: Record<string, number | null>,
) {
  const checked = Object.keys(positions).length;
  await testDb.db.insert(rankCheckRuns).values({
    id,
    configId: "config",
    projectId: "project",
    status: "completed",
    keywordsTotal: 1,
    keywordsChecked: checked,
    startedAt: new Date().toISOString(),
  });
  for (const [keywordId, position] of Object.entries(positions)) {
    await testDb.db.insert(rankSnapshots).values({
      runId: id,
      trackingKeywordId: keywordId,
      keyword: "seo tool",
      device: "desktop",
      position,
    });
  }
  await onRankRunCompleted(id);
}

const incidentKeys = async () =>
  (await testDb.db.select().from(alertIncidents))
    .map((i) => `${i.incidentKey}:${i.severity}`)
    .sort();

it("raises a critical band exit when a keyword falls from 3 to 12", async () => {
  await enableRankings();
  await trackerRun("r1", { [KW]: 3 });
  await trackerRun("r2", { [KW]: 12 });
  expect(await incidentKeys()).toContain(
    `rank_band_exit:keyword:${KW}:critical`,
  );
});

it("raises nothing for a keyword the run did not check", async () => {
  await enableRankings();
  await trackerRun("r1", { [KW]: 3 });
  await trackerRun("r2", {});
  expect(await incidentKeys()).toEqual([]);
});

it("needs two consecutive not-found readings to raise", async () => {
  await enableRankings();
  await trackerRun("r1", { [KW]: 5 });
  await trackerRun("r2", { [KW]: null });
  expect(await incidentKeys()).toEqual([]);
  await trackerRun("r3", { [KW]: null });
  expect(await incidentKeys()).toContain(
    `rank_drop_positions:keyword:${KW}:critical`,
  );
});

async function saveRankings(enabled: boolean, frequency: "weekly" | "daily") {
  const monitors: MonitorSetting[] = [
    { type: "rankings", enabled, frequency },
    { type: "rankings_priority", enabled, frequency: "daily" },
  ];
  const estimate = await MonitoringCostService.estimate("project", {
    monitors,
  });
  await MonitoringSetupService.saveSetup(
    {
      projectId: "project",
      organizationId: "organization",
      userId: "user",
      domain: "openseo.so",
    },
    {
      enabled: true,
      timezone: "UTC",
      preset: "small_business",
      monthlyCreditLimit: null,
      monitors,
      responsibleUserIds: ["user"],
      estimateSeen: { totalMonthlyCredits: estimate.totalMonthlyCredits },
    },
  );
}

const trackerInterval = async () =>
  (await testDb.db.select().from(rankTrackingConfigs))[0]?.scheduleInterval;

it("restores the tracker's interval when the rankings monitor turns off", async () => {
  await testDb.db
    .update(rankTrackingConfigs)
    .set({ scheduleInterval: "monthly" });
  await saveRankings(true, "weekly");
  expect(await trackerInterval()).toBe("weekly");
  await saveRankings(false, "weekly");
  expect(await trackerInterval()).toBe("monthly");
});

it("raises a weekly tracker to daily and starts no priority subset run", async () => {
  await saveRankings(true, "daily");
  expect(await trackerInterval()).toBe("daily");
  await testDb.db.insert(monitoredAssets).values({
    id: "priority",
    projectId: "project",
    type: "keyword",
    rankKeywordId: KW,
    createdAt: T,
  });
  const create = vi.fn();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only create is exercised by this test
  const env = { RANK_CHECK_WORKFLOW: { create } } as unknown as Env;
  expect(
    await startPriorityRun(env, {
      projectId: "project",
      organizationId: "organization",
    }),
  ).toBe(0);
  expect(create).not.toHaveBeenCalled();
});
