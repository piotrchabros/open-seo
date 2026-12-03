import { beforeEach, describe, expect, it, vi } from "vitest";
import { growthActionEvidence, growthActions, projects } from "@/db/schema";
import { GrowthActionService } from "./GrowthActionService";
import {
  actionValues,
  growthActionTestSupport,
} from "./growthActionTestSupport";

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

const { actions, seedPrompt, seedWrite } = growthActionTestSupport(testDb);

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(projects).values({
    id: "other",
    organizationId: "organization",
    name: "Other",
    domain: "other.example",
  });
});

describe("listActions", () => {
  it("orders Review by theme's best action then opportunity, and Tasks by score with null last", async () => {
    await testDb.db.insert(growthActions).values([
      actionValues("a-low", { theme: "b", opportunity: "low", score: 90 }),
      actionValues("b-high", { theme: "b", opportunity: "high", score: 10 }),
      actionValues("c-high", { theme: "a", opportunity: "high", score: 20 }),
      actionValues("d-medium", {
        theme: "a",
        opportunity: "medium",
        score: 99,
      }),
    ]);
    await testDb.db.insert(growthActions).values([
      actionValues("e-null", {
        theme: "a",
        opportunity: "high",
        score: null,
        status: "open",
      }),
      actionValues("f-open", { status: "open", score: 80 }),
    ]);

    const review = await GrowthActionService.listActions({
      projectId: "project",
      view: "review",
    });
    // Both themes' best rows are high; the higher score wins, so "a" leads.
    expect(review.actions.map((row) => row.id)).toEqual([
      "c-high",
      "d-medium",
      "b-high",
      "a-low",
    ]);

    const tasks = await GrowthActionService.listActions({
      projectId: "project",
      view: "tasks",
    });
    expect(tasks.actions.map((row) => row.id)).toEqual(["f-open", "e-null"]);
    expect(tasks.counts).toMatchObject({ proposed: 4, open: 2 });
  });
});

describe("getAction", () => {
  it("flags finding evidence whose source is gone as removed", async () => {
    await testDb.db.insert(growthActions).values(actionValues("kept"));
    await testDb.db.insert(growthActionEvidence).values(
      (["finding", "metric"] as const).map((kind) => ({
        id: kind,
        actionId: "kept",
        evidenceKey: kind,
        position: 0,
        kind,
        label: kind,
        provenance: "measured" as const,
        observedAt: "2026-01-01T00:00:00Z",
      })),
    );

    const detail = await GrowthActionService.getAction({
      projectId: "project",
      actionId: "kept",
    });
    expect(
      Object.fromEntries(detail.evidence.map((e) => [e.kind, e.removed])),
    ).toEqual({ finding: true, metric: false });
  });

  it("does not return another project's action", async () => {
    await testDb.db
      .insert(growthActions)
      .values(actionValues("foreign", { projectId: "other" }));

    await expect(
      GrowthActionService.getAction({
        projectId: "project",
        actionId: "foreign",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("createAction", () => {
  const create = (promptId: string) =>
    GrowthActionService.createAction({
      projectId: "project",
      organizationId: "organization",
      actor: { kind: "user", userId: "person", label: null },
      type: "content",
      title: "My article",
      opportunity: "high",
      effort: "small",
      targets: [{ kind: "prompt", promptId }],
    });

  it("returns the action that already covers the same problem", async () => {
    await seedWrite();

    const created = await create("prompt");

    const [imported, ...others] = await actions();
    expect(others).toEqual([]);
    expect(imported.origin).toBe("imported");
    expect(created).toEqual({ actionId: imported.id, alreadyExists: true });
  });

  it("refuses a prompt of another project", async () => {
    await seedPrompt("other", "foreign");

    await expect(create("foreign")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await actions()).toEqual([]);
  });
});
