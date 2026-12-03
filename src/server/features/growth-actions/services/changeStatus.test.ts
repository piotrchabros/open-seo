import { eq, ne } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiPromptOverrides,
  contentItems,
  contentRecommendations,
  growthActions,
  growthJobs,
  projects,
  schemaChecks,
  schemaRecommendations,
} from "@/db/schema";
import {
  changeGrowthActionStatusSchema,
  type UserActionStatus,
} from "@/types/schemas/growthActions";
import { GrowthActionService } from "./GrowthActionService";
import {
  actionValues,
  day,
  growthActionTestSupport,
} from "./growthActionTestSupport";

// `beforeWrite` runs once, after a change has read everything and before its
// first write: the window in which a concurrent change can win. `afterWrite`
// runs once, right after that write.
const { testDb, race } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  const hook: { beforeWrite?: () => unknown; afterWrite?: () => unknown } = {};
  return { testDb: await createTestDb(), race: hook };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: async () => {} },
  },
}));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: async (build: Parameters<typeof testDb.runBatch>[0]) => {
    const { beforeWrite, afterWrite } = race;
    race.beforeWrite = race.afterWrite = undefined;
    await beforeWrite?.();
    await testDb.runBatch(build);
    await afterWrite?.();
  },
  DB_BATCH_SIZE: 50,
}));

const { actions, statuses, syncAt, moves, dump, seedWrite } =
  growthActionTestSupport(testDb);

const ARTICLE = "content:prompt:prompt";

/** What a person does on day `n`. */
const change = (
  n: number,
  to: UserActionStatus,
  actionIds: string[],
  userId = "person",
) => {
  vi.setSystemTime(day(n));
  return GrowthActionService.changeStatus({
    projectId: "project",
    actionIds,
    to,
    actor: { kind: "user", userId, label: null },
  });
};

const article = (
  status: "ready" | "published",
): typeof contentItems.$inferInsert => ({
  id: "article",
  projectId: "project",
  promptId: "prompt",
  origin: "prompt",
  title: "Article",
  status,
  authorId: "person",
  createdAt: day(4),
  updatedAt: day(4),
});

/** A content refresh closes or reopens the row on day `n`. */
const refresh = (status: "open" | "done", n: number) =>
  testDb.db
    .update(contentRecommendations)
    .set({ status, closedByUser: false, updatedAt: day(n) });

/** The write recommendation's status and whether a person closed it. */
const contentRow = async () => {
  const [row] = await testDb.db.select().from(contentRecommendations);
  return [row.status, row.closedByUser];
};

/** Imports the write recommendation; a person sets its action on day 3. */
async function importedWrite(to: UserActionStatus) {
  await seedWrite();
  await syncAt(2);
  const ids = (await actions()).map((row) => row.id);
  await change(3, to, ids);
  return ids;
}

beforeEach(async () => {
  race.beforeWrite = race.afterWrite = undefined;
  await testDb.seedProject();
  await testDb.db.insert(projects).values({
    id: "other",
    organizationId: "organization",
    name: "Other",
    domain: "other.example",
  });
});

describe("changeStatus", () => {
  it.each([
    {
      // Still legal from where the winner left it, so it is tried once more.
      winner: "in_progress",
      result: { changed: 1, skipped: [] },
      chain: [
        ["open", "in_progress", "winner"],
        ["in_progress", "done", "loser"],
      ],
    },
    {
      winner: "dismissed",
      result: { changed: 0, skipped: [{ actionId: "raced" }] },
      chain: [["open", "dismissed", "winner"]],
    },
  ] as const)(
    "keeps one truthful history when completing loses to $winner",
    async ({ winner, result, chain }) => {
      await testDb.db
        .insert(growthActions)
        .values(actionValues("raced", { status: "open" }));
      race.beforeWrite = () => change(2, winner, ["raced"], "winner");

      expect(await change(3, "done", ["raced"], "loser")).toMatchObject(result);

      const { events, actions: rows } = await dump();
      expect(
        events.map((e) => [e.fromStatus, e.toStatus, e.actorUserId]),
      ).toEqual(chain);
      expect(rows).toMatchObject([
        { status: chain.at(-1)?.[1], lastEventId: events.at(-1)?.id },
      ]);
    },
  );

  it("does not repeat a change that was written before the next one", async () => {
    await testDb.db
      .insert(growthActions)
      .values(actionValues("raced", { status: "open" }));
    race.afterWrite = () => change(3, "open", ["raced"]);

    expect(await change(2, "dismissed", ["raced"])).toEqual({
      changed: 1,
      skipped: [],
    });

    expect(await moves("raced")).toEqual([
      "dismissed:dismissed",
      "open:reopened",
    ]);
  });

  it("keeps an action reopened while a sync holds its older closed finding", async () => {
    const ids = await importedWrite("open");
    await testDb.db
      .update(contentRecommendations)
      .set({ status: "dismissed", closedByUser: true, updatedAt: day(4) });
    race.beforeWrite = async () => {
      await change(5, "dismissed", ids);
      await change(6, "open", ids);
    };

    await syncAt(5);

    expect(await moves(ARTICLE)).toEqual([
      "open:kept",
      "dismissed:dismissed",
      "open:reopened",
    ]);
    expect(await contentRow()).toEqual(["open", false]);
  });

  it("carries dismiss, done and reopen to the recommendations, and a sync keeps them", async () => {
    await seedWrite();
    await testDb.db.insert(schemaChecks).values({
      id: "check",
      projectId: "project",
      mode: "site",
      rootUrl: "https://openseo.so/",
      domain: "openseo.so",
      createdAt: day(1),
    });
    await testDb.db.insert(schemaRecommendations).values(
      (["Organization", "WebSite"] as const).map((schemaType) => ({
        id: schemaType,
        projectId: "project",
        domain: "openseo.so",
        schemaType,
        scope: "site" as const,
        stage: "generate" as const,
        priority: 5,
        reasonKey: "critical_issues" as const,
        sourceCheckId: "check",
        generatedMarkup: schemaType === "WebSite" ? "{}" : null,
        createdAt: day(1),
        updatedAt: day(1),
      })),
    );
    await syncAt(2);
    const ids = (await actions()).map((row) => row.id);
    expect(ids).toHaveLength(3);

    const read = async () => ({
      statuses: await statuses(),
      sources: (await dump()).sources,
      events: (await dump()).events,
      content: await testDb.db.select().from(contentRecommendations),
      schema: await testDb.db
        .select()
        .from(schemaRecommendations)
        .orderBy(schemaRecommendations.id),
    });
    const reopened = ["open", false, "generate", null, "deploy", null];
    for (const [n, to, expected] of [
      [
        3,
        "dismissed",
        ["dismissed", true, "dismissed", null, "dismissed", null],
      ],
      [5, "open", reopened],
      [7, "done", ["done", true, "recheck", day(7), "recheck", day(7)]],
      [9, "open", reopened],
    ] as const) {
      expect(await change(n, to, ids)).toEqual({ changed: 3, skipped: [] });

      const after = await read();
      expect(Object.values(after.statuses)).toEqual([to, to, to]);
      expect([
        ...after.content.flatMap((r) => [r.status, r.closedByUser]),
        ...after.schema.flatMap((r) => [r.stage, r.deployedAt]),
      ]).toEqual(expected);

      await syncAt(n + 1);
      expect(await read()).toEqual(after);
    }
    // A schema action marked done starts no check: a check costs money.
    expect(
      await testDb.db
        .select()
        .from(growthJobs)
        .where(ne(growthJobs.kind, "impactCapture")),
    ).toEqual([]);
  });

  it("keeps a dismissal when a refresh withdraws and reopens its recommendation", async () => {
    await importedWrite("dismissed");

    await refresh("done", 4);
    await syncAt(5);
    await refresh("open", 6);
    await syncAt(7);

    expect(await moves(ARTICLE)).toEqual(["dismissed:dismissed"]);
    expect(await contentRow()).toEqual(["dismissed", true]);
  });

  it("leaves a new finding of a dismissed action open in Content", async () => {
    await importedWrite("dismissed");
    await refresh("done", 4);
    await testDb.db.insert(contentItems).values(article("ready"));
    await testDb.db.insert(contentRecommendations).values({
      id: "publish",
      projectId: "project",
      type: "publish",
      promptId: "prompt",
      contentItemId: "article",
      reasonKey: "ready_not_published",
      priority: 100,
      source: "visibility",
      dedupeKey: "publish:article",
      createdAt: day(4),
      updatedAt: day(4),
    });

    await syncAt(5);
    await syncAt(6);

    expect(await statuses()).toEqual({ [ARTICLE]: "dismissed" });
    expect(
      await testDb.db
        .select({ status: contentRecommendations.status })
        .from(contentRecommendations)
        .where(eq(contentRecommendations.id, "publish")),
    ).toEqual([{ status: "open" }]);
  });

  it("reopens the recommendation of a returned action, which stays returned", async () => {
    await importedWrite("dismissed");

    await testDb.db.update(aiPromptOverrides).set({ priority: 5 });
    await syncAt(4);
    await syncAt(5);

    expect(await moves(ARTICLE)).toEqual([
      "dismissed:dismissed",
      "proposed:opportunity_rose",
    ]);
    expect(await contentRow()).toEqual(["open", false]);
  });

  it("keeps an action reopened although its finding is already resolved", async () => {
    const ids = await importedWrite("open");
    await testDb.db.insert(contentItems).values(article("published"));
    await refresh("done", 4);
    await syncAt(5);

    await change(6, "open", ids);
    await syncAt(7);

    expect(await moves(ARTICLE)).toEqual([
      "open:kept",
      "done:resolved_automatically",
      "open:reopened",
    ]);
    // Open again, it would be closed by the next refresh and undo the reopen.
    expect(await contentRow()).toEqual(["done", false]);
  });
});

it("reports changed and skipped in bulk and never touches another project", async () => {
  await testDb.db
    .insert(growthActions)
    .values([
      actionValues("mine"),
      actionValues("measured", { status: "measured" }),
      actionValues("foreign", { projectId: "other" }),
    ]);
  const before = await actions("other");
  const ids = ["mine", "mine", "measured", "foreign"];

  const moved = await change(2, "dismissed", ids);
  const edited = await GrowthActionService.updateAction({
    projectId: "project",
    organizationId: "organization",
    actionIds: ids,
    patch: { title: "Edited" },
  });

  expect(moved.changed).toBe(1);
  expect(new Set(moved.skipped.map((row) => row.actionId))).toEqual(
    new Set(["measured", "foreign"]),
  );
  expect(edited.changed).toBe(2);
  expect(edited.skipped).toMatchObject([{ actionId: "foreign" }]);
  expect(await actions("other")).toEqual(before);
});

it("accepts a note of at most 500 characters", () => {
  const accepts = (length: number) =>
    changeGrowthActionStatusSchema.safeParse({
      projectId: "project",
      actionIds: ["action"],
      to: "dismissed",
      note: "n".repeat(length),
    }).success;
  expect([accepts(500), accepts(501)]).toEqual([true, false]);
});
