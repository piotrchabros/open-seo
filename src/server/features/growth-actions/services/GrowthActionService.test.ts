import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  contentItems,
  contentRecommendations,
  growthActionEvidence,
  growthActions,
  projects,
  schemaChecks,
  schemaRecommendations,
} from "@/db/schema";
import type {
  GrowthActionCreate,
  GrowthActionPatch,
} from "@/types/schemas/growthActions";
import { GrowthActionService } from "./GrowthActionService";
import {
  actionValues,
  day,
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

const { actions, audit, dump, exec, seedPrompt, seedWrite, syncAt } =
  growthActionTestSupport(testDb);

const create = (targets?: GrowthActionCreate["targets"]) =>
  GrowthActionService.createAction({
    projectId: "project",
    organizationId: "organization",
    actor: { kind: "user", userId: "person", label: null },
    type: "content",
    title: "My article",
    opportunity: "high",
    effort: "small",
    targets,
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
  it("returns the action that already covers the same problem", async () => {
    await seedWrite();

    const created = await create([{ kind: "prompt", promptId: "prompt" }]);

    const [imported, ...others] = await actions();
    expect(others).toEqual([]);
    expect(imported.origin).toBe("imported");
    expect(created).toEqual({ actionId: imported.id, alreadyExists: true });
  });

  it("refuses a prompt of another project", async () => {
    await seedPrompt("other", "foreign");

    await expect(
      create([{ kind: "prompt", promptId: "foreign" }]),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await actions()).toEqual([]);
  });

  it("gives a page and the page it redirects to one optimize action", async () => {
    await audit("a1", 1, {});
    await exec(`INSERT INTO audit_pages (id, audit_id, url, redirect_url)
      VALUES ('page', 'a1', 'https://openseo.so/old', 'https://openseo.so/new')`);
    const optimize = (url: string) =>
      GrowthActionService.createAction({
        projectId: "project",
        organizationId: "organization",
        actor: { kind: "user", userId: "person", label: null },
        type: "optimize",
        title: "Improve the page",
        opportunity: "high",
        effort: "small",
        targets: [{ kind: "page", url }],
      });

    const first = await optimize("https://openseo.so/old");
    const second = await optimize("https://openseo.so/new");

    expect(await actions()).toHaveLength(1);
    expect(second).toEqual({ actionId: first.actionId, alreadyExists: true });
  });
});

const promptTarget = (promptId: string): GrowthActionPatch => ({
  targets: [{ kind: "prompt", promptId }],
});

describe("updateAction with targets", () => {
  const update = (actionId: string, patch: GrowthActionPatch) =>
    GrowthActionService.updateAction({
      projectId: "project",
      organizationId: "organization",
      actionIds: [actionId],
      patch,
    });
  it("adds targets once and takes the key they give the action", async () => {
    await seedPrompt();
    const { actionId } = await create();

    await update(actionId, promptTarget("prompt"));

    expect(await dump()).toMatchObject({
      actions: [{ id: actionId, dedupeKey: "content:prompt:prompt" }],
      targets: [{ actionId, promptId: "prompt" }],
    });
    await expect(
      update(actionId, promptTarget("prompt")),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This action already has targets.",
    });
  });

  it("changes nothing when a prompt belongs to another project", async () => {
    await seedPrompt("other", "foreign");
    const { actionId } = await create();

    await expect(
      update(actionId, { title: "Edited", ...promptTarget("foreign") }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Prompt not found.",
    });

    expect(await dump()).toMatchObject({
      actions: [{ title: "My article" }],
      targets: [],
    });
  });

  it("changes nothing when another action covers the target", async () => {
    const { actionId } = await create();
    await seedWrite();

    await expect(
      update(actionId, { title: "Edited", ...promptTarget("prompt") }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Another action already covers this target.",
    });

    const { actions: rows, targets } = await dump();
    expect(rows.find((row) => row.id === actionId)?.title).toBe("My article");
    expect(targets.filter((row) => row.actionId === actionId)).toEqual([]);
  });

  it("captures the baseline of an action that is already done", async () => {
    const { actionId } = await create();
    await GrowthActionService.changeStatus({
      projectId: "project",
      actionIds: [actionId],
      to: "done",
      actor: { kind: "user", userId: "person", label: null },
    });

    await update(actionId, {
      targets: [{ kind: "keyword", keyword: "seo tools" }],
    });

    const { baseline } = await GrowthActionService.getAction({
      projectId: "project",
      actionId,
    });
    expect(baseline?.values[0]).toMatchObject({
      targetLabel: "seo tools",
      metric: "rank_position",
    });
  });

  it("keeps the targets a person added to a finding without any", async () => {
    await testDb.db.insert(schemaChecks).values({
      id: "check",
      projectId: "project",
      mode: "site",
      rootUrl: "https://openseo.so/",
      domain: "openseo.so",
      createdAt: day(1),
    });
    await testDb.db.insert(schemaRecommendations).values({
      id: "organization",
      projectId: "project",
      domain: "openseo.so",
      schemaType: "Organization",
      scope: "site",
      stage: "generate",
      priority: 5,
      reasonKey: "critical_issues",
      sourceCheckId: "check",
      createdAt: day(1),
      updatedAt: day(1),
    });
    await syncAt(2);
    const [{ id, dedupeKey }] = await actions();
    await update(id, {
      targets: [{ kind: "page", url: "https://openseo.so/about" }],
    });

    await syncAt(3);

    expect(await dump()).toMatchObject({
      actions: [{ id, dedupeKey }],
      targets: [{ actionId: id, url: "https://openseo.so/about" }],
    });
  });

  it("keeps the targets a person added when the finding later brings its own", async () => {
    await testDb.db.insert(contentItems).values({
      id: "article",
      projectId: "project",
      origin: "title",
      title: "Article",
      status: "ready",
      authorId: "person",
      createdAt: day(1),
      updatedAt: day(1),
    });
    await testDb.db.insert(contentRecommendations).values({
      id: "publish",
      projectId: "project",
      type: "publish",
      contentItemId: "article",
      reasonKey: "ready",
      priority: 100,
      source: "visibility",
      dedupeKey: "publish:article",
      createdAt: day(1),
      updatedAt: day(1),
    });
    await syncAt(2);
    const [{ id }] = await actions();
    await update(id, { targets: [{ kind: "keyword", keyword: "seo tools" }] });

    await seedPrompt();
    await testDb.db.update(contentItems).set({ promptId: "prompt" });
    await testDb.db.update(contentRecommendations).set({ promptId: "prompt" });
    await syncAt(3);

    const { targets } = await dump();
    expect(new Set(targets.map((row) => row.targetKey))).toEqual(
      new Set(["keyword:seo tools", "prompt:prompt"]),
    );
  });
});
