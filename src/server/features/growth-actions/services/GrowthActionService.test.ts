import { beforeEach, describe, expect, it, vi } from "vitest";
import { growthActionEvidence, growthActions, projects } from "@/db/schema";
import { GrowthActionService } from "./GrowthActionService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));
// The sync has its own tests; here the stored rows are the input.
vi.mock("./syncActions", () => ({
  syncActions: vi.fn(),
}));

const action = (
  id: string,
  overrides: Partial<typeof growthActions.$inferInsert> = {},
): typeof growthActions.$inferInsert => ({
  id,
  projectId: "project",
  dedupeKey: id,
  type: "content",
  origin: "imported",
  status: "proposed",
  title: id,
  theme: "theme",
  reason: "reason",
  steps: "steps",
  opportunity: "medium",
  effort: "small",
  score: 50,
  lastEventId: `${id}-event`,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...overrides,
});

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
      action("a-low", { theme: "b", opportunity: "low", score: 90 }),
      action("b-high", { theme: "b", opportunity: "high", score: 10 }),
      action("c-high", { theme: "a", opportunity: "high", score: 20 }),
      action("d-medium", { theme: "a", opportunity: "medium", score: 99 }),
      action("e-null", {
        theme: "a",
        opportunity: "high",
        score: null,
        status: "open",
      }),
      action("f-open", { status: "open", score: 80 }),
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
    await testDb.db.insert(growthActions).values(action("kept"));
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
      .values(action("foreign", { projectId: "other" }));

    await expect(
      GrowthActionService.getAction({
        projectId: "project",
        actionId: "foreign",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
