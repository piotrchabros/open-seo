import { beforeEach, expect, it, vi } from "vitest";
import {
  alertIncidents,
  metricSnapshots,
  monitorRuns,
  monitorSchedules,
  monitoredAssets,
  monitoringProfiles,
  thresholdRules,
} from "@/db/schema";
import { buildPresetRules } from "@/shared/monitoring/presets";
import { RULE_DEFINITIONS } from "@/shared/monitoring/rules";
import { evaluateStoredRun, storeRun } from "../services/evaluateRun";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { collectIndexation } from "./indexation";

const { testDb, web, discoverSitemapEntries } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    web: { fetchReadinessPage: vi.fn(), fetchRobotsTxt: vi.fn() },
    discoverSitemapEntries: vi.fn(),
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
vi.mock("@/server/lib/readiness/fetchPage", () => web);
vi.mock("@/server/lib/audit/discovery", () => ({ discoverSitemapEntries }));

const T = "2026-12-01T03:00:00.000Z";
const PRICING = "https://openseo.so/pricing";
const html = (head = "") =>
  `<html><head><title>x</title>${head}</head><body>ok</body></html>`;
const ok = (url: string, head = "") => ({
  ok: true,
  finalUrl: url,
  status: 200,
  html: html(head),
  xRobotsTag: null,
  linkHeader: null,
});

// The indexation rules of the default preset, after a baseline run.
beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(monitoringProfiles).values({
    projectId: "project",
    enabled: true,
    preset: "small_business",
    createdAt: T,
    updatedAt: T,
  });
  await testDb.db.insert(monitorRuns).values([
    {
      id: "run-0",
      projectId: "project",
      monitor: "indexation",
      trigger: "scheduled",
      status: "complete",
      startedAt: T,
    },
    {
      id: "run-1",
      projectId: "project",
      monitor: "indexation",
      trigger: "scheduled",
      status: "running",
      startedAt: new Date().toISOString(),
    },
  ]);
  await testDb.db.insert(monitorSchedules).values({
    id: "schedule",
    projectId: "project",
    monitor: "indexation",
    enabled: true,
    frequency: "daily",
    baselineRunId: "run-0",
  });
  const rules = buildPresetRules("small_business").filter(
    (r) => RULE_DEFINITIONS[r.kind].source === "direct_fetch",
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
  await testDb.db.insert(monitoredAssets).values({
    id: "pricing",
    projectId: "project",
    type: "page",
    url: PRICING,
    urlKey: PRICING,
    isMoneyPage: true,
    createdAt: T,
  });
  web.fetchRobotsTxt.mockResolvedValue(null);
  discoverSitemapEntries.mockResolvedValue({ entries: [], incomplete: false });
});

async function run() {
  const [profile, assets] = await Promise.all([
    MonitoringRepository.getProfile("project"),
    MonitoringRepository.getAssets("project"),
  ]);
  const result = await collectIndexation({
    projectId: "project",
    organizationId: "organization",
    domain: "openseo.so",
    runId: "run-1",
    startedAt: new Date().toISOString(),
    profile,
    assets,
    customer: {
      userId: "system",
      userEmail: "s",
      organizationId: "organization",
    },
  });
  await storeRun({ projectId: "project", runId: "run-1", ...result });
  await evaluateStoredRun({
    projectId: "project",
    runId: "run-1",
    quality: result.quality,
  });
  return testDb.db.select().from(alertIncidents);
}

it("raises a critical incident when a priority page turns noindex", async () => {
  web.fetchReadinessPage.mockResolvedValue(
    ok(PRICING, '<meta name="robots" content="noindex, follow">'),
  );
  const incidents = await run();
  expect(incidents.map((i) => [i.incidentKey, i.severity])).toEqual([
    ["page_noindex:page:pricing", "critical"],
  ]);
});

it("raises nothing when a page times out once and then answers", async () => {
  web.fetchReadinessPage
    .mockResolvedValueOnce({
      ok: false,
      error: "The page took too long to respond.",
      status: null,
    })
    .mockResolvedValue(ok(PRICING));
  expect(await run()).toEqual([]);
  expect(web.fetchReadinessPage).toHaveBeenCalledTimes(2);
});

it("raises no sitemap drop when part of the sitemap did not answer", async () => {
  await testDb.db.insert(metricSnapshots).values({
    id: "baseline-sitemap",
    projectId: "project",
    runId: "run-0",
    metric: "sitemap_urls",
    scopeType: "project",
    scopeKey: "project",
    collectedAt: T,
    value: 200,
    source: "direct_fetch",
    dataQuality: "complete",
  });
  discoverSitemapEntries.mockResolvedValue({
    entries: Array.from({ length: 100 }, (_, i) => ({
      url: `https://openseo.so/p${i}`,
    })),
    incomplete: true,
  });
  web.fetchReadinessPage.mockImplementation(async (url: string) => ok(url));
  expect(await run()).toEqual([]);
});
