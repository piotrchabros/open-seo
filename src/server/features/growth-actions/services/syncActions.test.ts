/* eslint-disable max-lines -- one suite for the action sync, sharing its audit seeding and race hook */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { growthActions, growthActionSources } from "@/db/schema";
import {
  actionValues,
  day,
  everyStatus,
  growthActionTestSupport,
} from "./growthActionTestSupport";
import { syncDueActions } from "./syncActions";

// `duringSync` runs once, after a sync has read everything and before its
// first write: the window in which a concurrent change can win.
const { testDb, race, modelLoaded } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  const hook: { duringSync?: () => unknown } = {};
  return {
    testDb: await createTestDb(),
    race: hook,
    modelLoaded: () => {
      throw new Error("the action sync loaded a model module");
    },
  };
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
    const { duringSync } = race;
    race.duringSync = undefined;
    await duringSync?.();
    await testDb.runBatch(build);
  },
}));
// The queue must work without a model: loading one fails the whole file.
vi.mock("ai", modelLoaded);
vi.mock("@/server/lib/openrouter", modelLoaded);
vi.mock("@/server/lib/chatAgent", modelLoaded);

const support = growthActionTestSupport(testDb);
const { exec, audit, actions, statuses, sources, action, syncAt } = support;
const { moves, userSets, dump, expectOutcome } = support;

const TITLE = "technical:missing-title:openseo.so";
const THIN = "technical:thin-content:openseo.so";
const OK: ["ok", number] = ["ok", 200];

/** The first audit found one page without a title; a user then set `status`. */
async function imported(status: Parameters<typeof userSets>[1], n = 3) {
  await audit("a1", 1, { "missing-title": 1 });
  await syncAt(2);
  await userSets(TITLE, status, n);
}

beforeEach(async () => {
  race.duringSync = undefined;
  await testDb.seedProject();
  await exec(`INSERT INTO projects (id, organization_id, name, domain) VALUES
    ('z-oldest', 'organization', 'z', 'z.example'),
    ('a-newest', 'organization', 'a', 'a.example'),
    ('proposals', 'organization', 'p', 'p.example')`);
});

const AUDIT_FINDINGS: Record<string, () => Promise<unknown>> = {
  reported: () => audit("a2", 5, { "missing-title": 1 }),
  resolved: () => audit("a2", 5, {}),
  returned: async () => {
    await audit("a2", 5, {});
    await syncAt(6);
    await audit("a3", 7, { "missing-title": 1 });
  },
  // A deleted audit: removed counts as withdrawn.
  withdrawn: () => exec("DELETE FROM audits"),
};

it.each(everyStatus(Object.keys(AUDIT_FINDINGS)))(
  "audit issue %s, action %s",
  async (outcome, from) => {
    await audit("a1", 1, { "missing-title": 1 });
    const change = AUDIT_FINDINGS[outcome];
    await expectOutcome({ key: TITLE, from, change, outcome });
  },
);

describe("repeated and concurrent syncs", () => {
  it("writes nothing the second time", async () => {
    await audit("a1", 1, { "missing-title": 2, "thin-content": 1 });
    await syncAt(2);
    const before = await dump();
    expect(before.actions).toHaveLength(2);

    await syncAt(3);

    expect(await dump()).toEqual(before);
  });

  it("imports a finding once when two first syncs overlap", async () => {
    await audit("a1", 1, { "missing-title": 1, "thin-content": 1 });
    race.duringSync = () => syncAt(2);

    await syncAt(2);

    const { actions: rows, ...children } = await dump();
    expect(rows).toHaveLength(2);
    for (const table of Object.values(children)) {
      expect(new Set(table.map((row) => row.actionId)).size).toBe(2);
      expect(table).toHaveLength(2);
    }
    expect(new Set(children.events.map((event) => event.id))).toEqual(
      new Set(rows.map((row) => row.lastEventId)),
    );
  });

  it("writes no event or source for an action another writer created first", async () => {
    const types = [
      "title-too-long",
      "title-too-short",
      "missing-h1",
      "multiple-h1",
      "heading-order-skip",
      "thin-content",
      "images-missing-alt",
      "no-outgoing-links",
      "noindex-page",
      "canonical-conflict",
    ];
    await audit(
      "a1",
      1,
      Object.fromEntries(["missing-title", ...types].map((type) => [type, 1])),
    );
    // Without sources of its own, so no unique key can hide the loser's.
    race.duringSync = () =>
      testDb.db
        .insert(growthActions)
        .values(actionValues("first", { dedupeKey: TITLE }));

    await syncAt(2);

    const { actions: rows, events, sources: stored } = await dump();
    expect(rows).toHaveLength(11);
    // One each for the ten others.
    const others = new Set(
      rows.map((row) => row.id).filter((id) => id !== "first"),
    );
    for (const table of [events, stored]) {
      expect(table).toHaveLength(10);
      expect(new Set(table.map((row) => row.actionId))).toEqual(others);
    }
  });

  it.each([
    ["another sync", () => syncAt(6), "done"],
    ["a user starting it", () => userSets(TITLE, "in_progress", 6), "done"],
    [
      "a user dismissing it",
      () => userSets(TITLE, "dismissed", 6),
      "dismissed",
    ],
  ])(
    "records one truthful completion against %s",
    async (_, change, status) => {
      await imported("open");
      await audit("a2", 5, {});
      race.duringSync = change;

      await syncAt(6);

      expect(await action(TITLE)).toMatchObject({
        status,
        problemResolvedAt: day(6),
      });
      expect(await moves(TITLE)).toEqual(
        status === "done" ? ["done:resolved_automatically"] : [],
      );
      expect(await sources(TITLE)).toMatchObject([{ state: "resolved" }]);
    },
  );
});

describe("audit issues", () => {
  it("counts every page of one action per type and saves 25 as targets", async () => {
    await audit("a1", 1, { "missing-title": 200, "thin-content": 3 });

    await syncAt(2);

    const { targets, evidence } = await dump();
    const summary = (await actions()).map(({ id, dedupeKey }) => [
      dedupeKey,
      targets.filter((row) => row.actionId === id).length,
      ...evidence.flatMap((row) =>
        row.actionId === id ? [row.valueText] : [],
      ),
    ]);
    expect(summary).toEqual([
      [TITLE, 25, "200"],
      [THIN, 3, "3"],
    ]);
  });

  it.each<[string | null, Parameters<typeof audit>[3]]>([
    ["crawl-rate-limited", {}],
    ["crawl-time-limit", {}],
    ["crawl-credits-exhausted", {}],
    ["crawl-page-limit", {}],
    [null, { excludePaths: ["/blog"] }],
    [null, { status: "running" }],
    [null, { status: "failed" }],
    [null, { host: "blog.openseo.so" }],
    ["javascript-rendering-suspected", {}],
    ["blocked-page", { pages: [OK, ["blocked", 403]] }],
    ["rate-limited-page", { pages: [OK, ["rate_limited", 429]] }],
    ["server-error", { pages: [OK, ["ok", 500]] }],
    [null, { pages: [OK, ["error", 0]] }],
    [null, { pages: [["error", 0]] }],
    [null, { pages: [["ok", 404]] }],
    [null, { pages: [] }],
  ])(
    "resolves nothing from a newer audit with %s %o",
    async (stop, options) => {
      await imported("open");

      await audit("a2", 5, stop ? { [stop]: 1 } : {}, options);
      await syncAt(6);

      // A stopped crawl or an unreadable page is a finding of its own.
      const stopped = stop && { [`technical:${stop}:openseo.so`]: "proposed" };
      expect(await statuses()).toEqual({ [TITLE]: "open", ...stopped });
      expect(await sources(TITLE)).toEqual([
        { state: "open", lastSeenAt: day(1) },
      ]);
    },
  );

  it("resolves unreadable pages too once an audit reads the site, 4xx pages aside", async () => {
    const unreadable = {
      "blocked-page": 1,
      "rate-limited-page": 1,
      "server-error": 1,
      "javascript-rendering-suspected": 1,
    };
    await audit("a1", 1, { "missing-title": 1, ...unreadable });
    await syncAt(2);

    await audit("a2", 5, {}, { pages: [OK, ["ok", 404]] });
    await syncAt(6);

    expect(Object.values(await statuses())).toEqual(
      Array(5).fill("no_longer_applies"),
    );
  });

  it("treats www and the bare host as one, and another host on its own", async () => {
    const BLOG = "technical:missing-title:blog.openseo.so";
    await audit("www", 1, { "missing-title": 1 }, { host: "www.openseo.so" });
    await audit("blog", 2, { "missing-title": 1 }, { host: "blog.openseo.so" });
    await syncAt(3);
    expect(await statuses()).toEqual({
      [TITLE]: "proposed",
      [BLOG]: "proposed",
    });

    await audit("bare", 4, {});
    await syncAt(5);

    expect(await statuses()).toEqual({
      [TITLE]: "no_longer_applies",
      [BLOG]: "proposed",
    });
  });

  it.each(["proposed", "open", "dismissed"] as const)(
    "revives nothing when the newest audit is deleted (%s)",
    async (from) => {
      await imported(from);
      await audit("a2", 5, {});
      await syncAt(6);
      const before = await dump();

      await exec("DELETE FROM audits WHERE id = 'a2'");
      await syncAt(7);

      expect(await dump()).toEqual(before);
    },
  );

  it("completes nothing from an older clean audit once the newest is deleted", async () => {
    await audit("a0", 0, {});
    await imported("open");

    await exec("DELETE FROM audits WHERE id = 'a1'");
    await syncAt(5);

    expect(await statuses()).toEqual({ [TITLE]: "open" });
  });

  /** An analysis signal on the same action, last reported on day 3. */
  const signal = async (
    state: "open" | "withdrawn" | "resolved",
    key = TITLE,
  ) =>
    testDb.db.insert(growthActionSources).values({
      id: "signal",
      projectId: "project",
      actionId: (await action(key)).id,
      kind: "analysis_signal",
      state,
      sourceKey: "signal:bot-errors:openseo.so",
      label: "Bot errors",
      lastSeenAt: day(3),
    });

  it.each(["open", "withdrawn"] as const)(
    "completes an action over its %s signal, and a reopening stands",
    async (state) => {
      await imported("open");
      await signal(state);

      await audit("a2", 5, {});
      await syncAt(6);
      expect(await action(TITLE)).toMatchObject({
        status: "done",
        problemResolvedAt: day(6),
      });

      await userSets(TITLE, "open", 7);
      await syncAt(8);
      expect(await statuses()).toEqual({ [TITLE]: "open" });
    },
  );

  it.each(["open", "withdrawn", "resolved"] as const)(
    "completes nothing when the audit is deleted beside a signal that is %s",
    async (state) => {
      await imported("open");
      await signal(state);

      await exec("DELETE FROM audits");
      await syncAt(6);

      expect(await action(TITLE)).toMatchObject({
        status: "open",
        problemResolvedAt: null,
      });
    },
  );

  it("follows a recommendation dismissed at its source over a signal that is still open", async () => {
    await support.seedWrite();
    await syncAt(2);
    await userSets("content:prompt:prompt", "open", 3);
    await signal("open", "content:prompt:prompt");

    await exec(`UPDATE content_recommendations SET status = 'dismissed',
      closed_by_user = 1, updated_at = '${day(5)}'`);
    await syncAt(6);

    expect(await statuses()).toEqual({ "content:prompt:prompt": "dismissed" });
  });

  it("never touches another project's rows", async () => {
    const sameHost = { projectId: "z-oldest" };
    await audit("b1", 1, { "missing-title": 1 }, sameHost);
    await imported("open");
    expect(await actions("z-oldest")).toEqual([]);
    await syncAt(2, "z-oldest");
    const before = await actions("z-oldest");
    expect(before).toHaveLength(1);

    await audit("a2", 3, {});
    await syncAt(4);

    expect(await statuses()).toEqual({ [TITLE]: "done" });
    expect(await actions("z-oldest")).toEqual(before);
  });
});

describe("done and dismissed actions", () => {
  it("is still detected only by an audit after its completion, and stays done", async () => {
    await imported("done", 10);

    await audit("a2", 8, { "missing-title": 1 });
    await syncAt(11);
    expect(await action(TITLE)).toMatchObject({ stillDetected: false });

    await audit("a3", 12, { "missing-title": 1 });
    await syncAt(13);
    expect(await action(TITLE)).toMatchObject({
      status: "done",
      stillDetected: true,
    });
  });

  it("returns only through an audit that finished after the resolution", async () => {
    await imported("done");
    await audit("a2", 5, {});
    await syncAt(10);

    await audit("a3", 8, { "missing-title": 1 });
    await syncAt(11);
    expect(await statuses()).toEqual({ [TITLE]: "done" });

    await audit("a4", 12, { "missing-title": 1 });
    await syncAt(13);
    expect(await statuses()).toEqual({ [TITLE]: "open" });
  });

  it("returns a dismissed action once its system level rises, and keeps it", async () => {
    await imported("dismissed");
    // The user's own rating plays no part in the comparison.
    await exec(
      "UPDATE growth_actions SET opportunity = 'low', rating_edited_at = 'x'",
    );

    await audit("a2", 5, { "missing-title": 2 });
    await syncAt(6);
    expect(await statuses()).toEqual({ [TITLE]: "dismissed" });

    await audit("a3", 7, { "missing-title": 200 });
    await syncAt(8);
    expect(await action(TITLE)).toMatchObject({
      status: "proposed",
      returnReason: "opportunity_rose",
    });
    expect(await moves(TITLE)).toEqual(["proposed:opportunity_rose"]);

    const before = await dump();
    await syncAt(9);
    expect(await dump()).toEqual(before);
  });

  it("keeps a completed action with its history when the audit is deleted", async () => {
    await imported("done");
    const {
      actions: [done],
      ...before
    } = await dump();

    await exec("DELETE FROM audits");
    await syncAt(4);

    const after = await dump();
    expect(after.actions).toMatchObject([
      { status: "done", title: done.title },
    ]);
    expect(after).toMatchObject({
      evidence: before.evidence,
      targets: before.targets,
    });
    expect(after.events).toEqual(before.events);
  });
});

it("keeps user edits while the system rating, evidence and targets refresh", async () => {
  await audit("a0", 0, { "thin-content": 1 }, { host: "blog.openseo.so" });
  await imported("open");
  await exec(`UPDATE growth_actions SET title = 'Mine', theme = 'Mine', reason = 'Mine',
    steps = 'Mine', opportunity = 'low', effort = 'large', text_edited_at = 'x',
    rating_edited_at = 'x' WHERE dedupe_key = '${TITLE}'`);
  const before = await action(TITLE);

  await audit("a2", 5, { "missing-title": 200 });
  await audit("b2", 5, { "thin-content": 200 }, { host: "blog.openseo.so" });
  await syncAt(6);

  const after = await action(TITLE);
  expect(after).toMatchObject({
    title: "Mine",
    theme: "Mine",
    reason: "Mine",
    steps: "Mine",
    opportunity: "low",
    effort: "large",
    systemOpportunity: "high",
  });
  expect(after.score).toBeGreaterThan(before.score ?? 0);
  const { evidence, targets } = await dump();
  expect(evidence.map((row) => row.valueText)).toEqual(["200", "200"]);
  expect(targets.filter((row) => row.actionId === after.id)).toHaveLength(25);
  // An action nobody edited follows the import.
  const unedited = await action("technical:thin-content:blog.openseo.so");
  expect(unedited.opportunity).toBe("high");
  expect(unedited.reason).toContain("200 pages");
});

describe("syncDueActions", () => {
  const syncTimes = async () =>
    (
      await testDb.client.execute(
        "SELECT actions_synced_at AS at FROM growth_settings ORDER BY project_id DESC",
      )
    ).rows.map((row) => row.at);

  // In the order of `syncTimes`. Ids sort against the sync order, so only the
  // sync time can explain which project goes first.
  beforeEach(async () => {
    for (const [projectId, syncedOn, status] of [
      ["z-oldest", 2, "dismissed"],
      ["proposals", 1, "proposed"],
      ["a-newest", 4, "open"],
    ] as const) {
      await audit(`${projectId}-1`, 1, { "missing-title": 1 }, { projectId });
      await syncAt(syncedOn, projectId);
      await userSets(TITLE, status, syncedOn, projectId);
      // News to write, so a sync reaches its first batch.
      await audit(`${projectId}-2`, 8, { "missing-title": 2 }, { projectId });
    }
    vi.setSystemTime(day(9));
  });

  it("syncs the oldest project first and stops once 60 s are spent", async () => {
    race.duringSync = () => vi.setSystemTime(Date.parse(day(9)) + 60_000);

    await syncDueActions();

    expect(await syncTimes()).toEqual([day(9), day(1), day(4)]);
  });

  it("goes on after a failing project and never visits one with only proposals", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    race.duringSync = () => {
      throw new Error("database down");
    };

    await syncDueActions();

    expect(log).toHaveBeenCalledOnce();
    expect(await syncTimes()).toEqual([day(2), day(1), day(9)]);
  });
});
