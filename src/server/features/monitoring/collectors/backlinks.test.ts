import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import {
  alertIncidents,
  backlinkChanges,
  monitorRuns,
  monitorSchedules,
  monitoredBacklinkDomains,
  monitoredBacklinks,
  monitoringProfiles,
  thresholdRules,
} from "@/db/schema";
import { evaluateStoredRun, storeRun } from "../services/evaluateRun";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { collectBacklinks } from "./backlinks";

const { testDb, provider } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    provider: { fetchReferringDomains: vi.fn(), fetchBacklinksRows: vi.fn() },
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
vi.mock("@/server/lib/dataforseo/backlinks", () => provider);

const T = "2026-12-01T03:00:00.000Z";
const page = (items: unknown[]) => ({
  data: { items, totalCount: items.length },
  billing: { path: ["backlinks"], costUsd: 0.024 },
});

// Stored after a baseline run: three marked domains and an unmarked one,
// one link each. The new run lists only the unmarked domain, and its link
// is no longer in the live sample.
async function seed() {
  await testDb.db.insert(monitoringProfiles).values({
    projectId: "project",
    enabled: true,
    preset: "agency",
    createdAt: T,
    updatedAt: T,
  });
  await testDb.db.insert(monitorRuns).values(
    ["run-0", "run-1"].map((id) => ({
      id,
      projectId: "project",
      monitor: "backlinks" as const,
      trigger: "scheduled" as const,
      status: id === "run-0" ? ("complete" as const) : ("running" as const),
      startedAt: id === "run-0" ? T : new Date().toISOString(),
    })),
  );
  await testDb.db.insert(monitorSchedules).values({
    id: "schedule",
    projectId: "project",
    monitor: "backlinks",
    enabled: true,
    frequency: "weekly",
    baselineRunId: "run-0",
    lastSuccessAt: T,
  });
  await testDb.db.insert(thresholdRules).values(
    (["critical", "warning"] as const).map((severity) => ({
      id: severity,
      projectId: "project",
      kind: "backlink_domain_lost_marked" as const,
      area: "backlinks" as const,
      severity,
      metric: "domain_lost",
      scopeType: "domain" as const,
      comparison: "previous_snapshot" as const,
      operator: "state_is" as const,
      thresholdValue: 1,
      cooldownHours: 168,
      updatedAt: T,
    })),
  );
  const marks = {
    watched: "watched",
    important: "important",
    excluded: "excluded",
    plain: null,
  } as const;
  for (const [name, mark] of Object.entries(marks)) {
    await testDb.db.insert(monitoredBacklinkDomains).values({
      id: name,
      projectId: "project",
      domain: `${name}.example`,
      mark,
      firstSeenRunId: "run-0",
      lastSeenRunId: "run-0",
    });
    await testDb.db.insert(monitoredBacklinks).values({
      id: `link-${name}`,
      projectId: "project",
      domainId: name,
      sourceUrl: `https://${name}.example/post`,
      targetUrl: "https://openseo.so/",
      dofollow: true,
      firstSeenRunId: "run-0",
      lastSeenRunId: "run-0",
    });
  }
}

async function runCollector() {
  const profile = await MonitoringRepository.getProfile("project");
  const result = await collectBacklinks({
    projectId: "project",
    organizationId: "organization",
    domain: "openseo.so",
    runId: "run-1",
    startedAt: new Date().toISOString(),
    profile,
    assets: [],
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
}

beforeEach(async () => {
  await testDb.seedProject();
  await seed();
  provider.fetchReferringDomains.mockResolvedValue(
    page([{ domain: "plain.example", rank: 10, backlinks: 1 }]),
  );
  provider.fetchBacklinksRows.mockResolvedValue(page([]));
});

const changes = async () =>
  (await testDb.db.select().from(backlinkChanges))
    .map((c) => `${c.kind}:${c.domainId}`)
    .sort();

it("records a lost domain and its link, and raises critical for a watched domain and warning for an important one", async () => {
  await runCollector();
  expect(await changes()).toEqual(
    expect.arrayContaining(["lost_domain:watched", "lost_link:watched"]),
  );
  const incidents = await testDb.db.select().from(alertIncidents);
  const bySeverity = incidents.map((i) => [i.scopeKey, i.severity]);
  expect(bySeverity).toHaveLength(2);
  expect(bySeverity).toEqual(
    expect.arrayContaining([
      ["important", "warning"],
      ["watched", "critical"],
    ]),
  );
});

it("does not count a link that only left the live sample as lost", async () => {
  await runCollector();
  expect(await changes()).not.toContain("lost_link:plain");
  const [plain] = await testDb.db
    .select()
    .from(monitoredBacklinks)
    .where(eq(monitoredBacklinks.id, "link-plain"));
  expect(plain).toMatchObject({ lostRunId: null, inSample: false });
});

it("records an excluded domain's loss without an incident", async () => {
  await runCollector();
  expect(await changes()).toContain("lost_domain:excluded");
  const incidents = await testDb.db.select().from(alertIncidents);
  expect(incidents.some((i) => i.scopeKey === "excluded")).toBe(false);
});

it("files a link from a subdomain under its listed domain", async () => {
  provider.fetchBacklinksRows.mockResolvedValue(
    page([
      {
        url_from: "https://blog.plain.example/post",
        url_to: "https://openseo.so/",
        domain_from: "blog.plain.example",
        dofollow: true,
      },
    ]),
  );
  await runCollector();
  const domains = await testDb.db.select().from(monitoredBacklinkDomains);
  expect(domains.map((d) => d.domain)).not.toContain("blog.plain.example");
  const links = await testDb.db.select().from(monitoredBacklinks);
  expect(
    links.find((l) => l.sourceUrl === "https://blog.plain.example/post"),
  ).toMatchObject({ domainId: "plain" });
});

const link = (path: string, firstSeen: string) => ({
  url_from: `https://plain.example/${path}`,
  url_to: "https://openseo.so/",
  domain_from: "plain.example",
  dofollow: true,
  first_seen: firstSeen,
});

it("reports a link as new only when the provider found it after the last run", async () => {
  provider.fetchBacklinksRows.mockResolvedValue(
    page([
      link("old", "2026-06-01 00:00:00 +00:00"),
      link("new", "2026-12-05 00:00:00 +00:00"),
    ]),
  );
  await runCollector();
  const added = (await testDb.db.select().from(backlinkChanges)).filter(
    (c) => c.kind === "new_link",
  );
  expect(added.map((c) => c.newValue)).toEqual(["https://plain.example/new"]);
  const links = await testDb.db.select().from(monitoredBacklinks);
  expect(links.map((l) => l.sourceUrl)).toContain("https://plain.example/old");
});
