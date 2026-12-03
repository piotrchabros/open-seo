import { beforeEach, describe, expect, it, vi } from "vitest";
import { GrowthActionService } from "./GrowthActionService";
import { day, growthActionTestSupport } from "./growthActionTestSupport";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: async () => {} },
  },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));

const { exec, audit, syncAt, userSets } = growthActionTestSupport(testDb);

beforeEach(async () => {
  await testDb.seedProject();
  await exec(`INSERT INTO projects (id, organization_id, name, domain)
    VALUES ('other', 'organization', 'Other', 'other.example')`);
});

describe("getIssues", () => {
  it("links the newest audit's issue to its done action as still detected", async () => {
    await audit("a1", 1, { "missing-title": 1 });
    await syncAt(2);
    await userSets("technical:missing-title:openseo.so", "done", 3);
    await audit("a2", 5, { "missing-title": 3 });
    vi.setSystemTime(day(6));

    const { audits, issues } = await GrowthActionService.getIssues({
      projectId: "project",
    });

    expect(audits.map((row) => row.id)).toEqual(["a2"]);
    expect(issues).toEqual([
      expect.objectContaining({
        issueType: "missing-title",
        auditId: "a2",
        pages: 3,
        actionStatus: "done",
        stillDetected: true,
      }),
    ]);
  });
});

describe("getIssuePages", () => {
  it("returns no pages for another project's audit", async () => {
    await audit("foreign", 1, { "missing-title": 2 }, { projectId: "other" });
    const pages = (projectId: string) =>
      GrowthActionService.getIssuePages({
        projectId,
        auditId: "foreign",
        issueType: "missing-title",
      });

    expect(await pages("other")).toEqual({
      urls: ["https://openseo.so/page-1", "https://openseo.so/page-2"],
    });
    expect(await pages("project")).toEqual({ urls: [] });
  });
});
