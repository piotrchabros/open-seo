/* eslint-disable max-lines -- one suite for the content and schema import, sharing its seeding helpers */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { growthActions, growthActionSources } from "@/db/schema";
import { changeStatus } from "./changeStatus";
import {
  actionValues,
  day,
  everyStatus,
  growthActionTestSupport,
} from "./growthActionTestSupport";

const { testDb, modelLoaded } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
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
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// The queue must work without a model: loading one fails the whole file.
vi.mock("ai", modelLoaded);
vi.mock("@/server/lib/openrouter", modelLoaded);
vi.mock("@/server/lib/chatAgent", modelLoaded);

const support = growthActionTestSupport(testDb);
const { exec, audit, actions, statuses, sources, action, syncAt } = support;
const { moves, userSets, dump, expectOutcome } = support;

const ARTICLE = "content:prompt:prompt";
const PERSON = { kind: "user", userId: "person", label: null } as const;

const value = (text: string | null) => (text === null ? "NULL" : `'${text}'`);

/** An open recommendation on a prompt, a content item, or both. */
const rec = (
  type: string,
  promptId: string | null,
  itemId: string | null,
  n = 1,
) =>
  exec(`INSERT INTO content_recommendations (id, project_id, type, prompt_id,
      content_item_id, reason_key, priority, source, dedupe_key, created_at, updated_at)
    VALUES ('${type}-${itemId}', 'project', '${type}', ${value(promptId)}, ${value(itemId)},
      'no_content', 100, 'visibility', '${type}:${itemId}', '${day(n)}', '${day(n)}')`);

const WRITE = "write-null";

/** An article for the prompt, published at /<id>, or a revision of one. */
const item = (id: string, status: string, revises: string | null = null) =>
  exec(`INSERT INTO content_items (id, project_id, prompt_id, revises_item_id, origin,
      title, status, publication_url, author_id, created_at, updated_at)
    VALUES ('${id}', 'project', 'prompt', ${value(revises)}, 'prompt', '${id}', '${status}',
      'https://openseo.so/${id}', 'user', '${day(1)}', '${day(1)}')`);

const schema = (id: string, stage: string, pageUrl: string | null, n = 1) =>
  exec(`INSERT INTO schema_recommendations (id, project_id, domain, schema_type, scope,
      page_url, stage, priority, reason_key, source_check_id, created_at, updated_at)
    VALUES ('${id}', 'project', 'openseo.so', '${pageUrl ? "Article" : "Organization"}',
      '${pageUrl ? "page" : "site"}', ${value(pageUrl)}, '${stage}', 5, 'critical_issues',
      'check', '${day(n)}', '${day(n)}')`);

// Each changes its row the way the owning feature would on day `n`.
const refreshedAway = (id: string, n: number) =>
  exec(`UPDATE content_recommendations SET status = 'done', closed_by_user = 0,
    updated_at = '${day(n)}' WHERE id = '${id}'`);
const personCloses = (id: string, status: "done" | "dismissed", n: number) =>
  exec(`UPDATE content_recommendations SET status = '${status}', closed_by_user = 1,
    updated_at = '${day(n)}' WHERE id = '${id}'`);
const setStage = (id: string, stage: string, n: number) =>
  exec(`UPDATE schema_recommendations SET stage = '${stage}',
    updated_at = '${day(n)}' WHERE id = '${id}'`);
const setItem = (id: string, status: string) =>
  exec(`UPDATE content_items SET status = '${status}' WHERE id = '${id}'`);

beforeEach(async () => {
  await testDb.seedProject();
  await exec(`
    INSERT INTO ai_trackers (id, project_id, created_at) VALUES ('tracker', 'project', 'x');
    INSERT INTO ai_prompts (id, tracker_id, topic, text, created_at)
      VALUES ('prompt', 'tracker', 'Tools', 'Which SEO tools?', 'x');
    INSERT INTO ai_prompt_overrides (prompt_id, priority, updated_at) VALUES ('prompt', 1, 'x');
    INSERT INTO schema_checks (id, project_id, mode, root_url, domain, created_at)
      VALUES ('check', 'project', 'site', 'https://openseo.so/', 'openseo.so', 'x');`);
});

it("imports every finding exactly once, with evidence, also when repeated", async () => {
  await audit("a1", 1, { "missing-title": 1 });
  await exec(`INSERT INTO audit_pages (id, audit_id, url, redirect_url)
    VALUES ('page', 'a1', 'https://openseo.so/old', 'https://openseo.so/new')`);
  await item("live", "published");
  await item("ready", "ready");
  await rec("write", "prompt", null);
  await rec("publish", "prompt", "ready");
  await rec("optimize", "prompt", "live");
  await rec("index", "prompt", "live");
  await rec("sponsor", "prompt", null);
  await schema("site", "generate", null);
  await schema("old", "generate", "https://openseo.so/old");
  await schema("new", "deploy", "https://www.openseo.so/new/?utm_source=x");
  // Closed before the first import: only a dismissal is kept.
  await schema("dismissed", "dismissed", "https://openseo.so/no");
  await schema("resolved", "resolved", "https://openseo.so/yes");

  await syncAt(2);

  const before = await dump();
  const summary = (await actions()).map(({ id, dedupeKey, type, status }) =>
    [
      dedupeKey,
      type,
      status,
      before.sources.filter((s) => s.actionId === id).length,
    ].join(" "),
  );
  expect(summary).toEqual([
    `${ARTICLE} content proposed 2`,
    "indexing:page:openseo.so/live indexing proposed 1",
    "optimize:page:openseo.so/live optimize proposed 1",
    "other:sponsor:prompt other proposed 1",
    "schema:Article:openseo.so/new schema proposed 2",
    "schema:Article:openseo.so/no schema dismissed 1",
    "schema:Organization:site:openseo.so schema proposed 1",
    "technical:missing-title:openseo.so technical proposed 1",
  ]);
  expect(new Set(before.evidence.map((row) => row.actionId)).size).toBe(8);

  await syncAt(2.5);
  expect(await dump()).toEqual(before);
});

describe("content recommendations", () => {
  const WRITE_FINDINGS: Record<string, () => Promise<unknown>> = {
    "closed as dismissed": () => personCloses(WRITE, "dismissed", 5),
    "closed as done": () => personCloses(WRITE, "done", 5),
    withdrawn: () => refreshedAway(WRITE, 5),
    "withdrawn, started": async () => {
      await item("article", "draft");
      await refreshedAway(WRITE, 5);
    },
    "withdrawn, then back": async () => {
      await refreshedAway(WRITE, 5);
      await syncAt(6);
      await exec(
        `UPDATE content_recommendations SET status = 'open', updated_at = '${day(7)}'`,
      );
    },
    resolved: async () => {
      await item("article", "published");
      await refreshedAway(WRITE, 5);
    },
  };

  it.each(everyStatus(Object.keys(WRITE_FINDINGS)))(
    "write recommendation %s, action %s",
    async (outcome, from) => {
      await rec("write", "prompt", null);
      const change = WRITE_FINDINGS[outcome];
      await expectOutcome({ key: ARTICLE, from, change, outcome });
    },
  );

  it("credits a closure to the person, and the rest of that sync to the system", async () => {
    await rec("write", "prompt", null);
    await audit("a1", 1, { "missing-title": 1 });
    await syncAt(2);
    await audit("a2", 3, {});
    await personCloses(WRITE, "dismissed", 4);

    await syncAt(5, "project", PERSON);

    const events = (await dump()).events.filter((row) => row.fromStatus);
    const actorOf = Object.fromEntries(
      events.map((row) => [row.reason, [row.actorKind, row.actorUserId]]),
    );
    expect(actorOf).toEqual({
      source_closed: ["user", "person"],
      no_longer_applies: ["system", null],
    });
  });

  const cite = () =>
    exec(`
      INSERT INTO ai_runs (id, tracker_id, project_id, trigger, status, location_code, language_code, created_at)
        VALUES ('run', 'tracker', 'project', 'manual', 'completed', 2840, 'en', 'x');
      INSERT INTO ai_observations (id, run_id, prompt_id, engine, branded, status)
        VALUES ('answer', 'run', 'prompt', 'chatgpt', 0, 'completed');
      INSERT INTO ai_sources (id, observation_id, url, domain, position)
        VALUES ('source', 'answer', 'https://openseo.so/article', 'openseo.so', 1);`);
  const indexState = (state: string) =>
    exec(`UPDATE content_items SET index_state = '${state}'`);

  it.each([
    [
      "publish",
      "published article",
      () => setItem("article", "published"),
      "done",
    ],
    ["publish", "tracked article", () => setItem("article", "tracked"), "done"],
    [
      "publish",
      "article back in draft",
      () => setItem("article", "draft"),
      "in_progress",
    ],
    ["index", "submitted page", () => indexState("submitted"), "done"],
    ["index", "indexed page", () => indexState("indexed"), "done"],
    [
      "index",
      "page not indexed",
      () => indexState("not_indexed"),
      "in_progress",
    ],
    [
      "optimize",
      "published revision",
      () => item("new", "published", "article"),
      "done",
    ],
    [
      "optimize",
      "draft revision",
      () => item("new", "draft", "article"),
      "in_progress",
    ],
    ["optimize", "cited page", cite, "done"],
    ["sponsor", "candidate gone", async () => {}, "in_progress"],
  ] as const)(
    "closed %s recommendation, %s",
    async (type, _, change, status) => {
      await item("article", type === "publish" ? "ready" : "published");
      await rec(type, "prompt", "article");
      await syncAt(2);
      const [{ dedupeKey }] = await actions();
      await userSets(dedupeKey, "in_progress", 3);

      await change();
      await refreshedAway(`${type}-article`, 5);
      await syncAt(6);

      expect(await action(dedupeKey)).toMatchObject({
        status,
        resolvedAutomatically: status === "done",
        problemResolvedAt: status === "done" ? day(6) : null,
      });
    },
  );

  /** The item reaches `status`; its action is linked to it and stays put. */
  const advance = async (
    key: string,
    id: string,
    status: "draft" | "ready" | "published",
    n: number,
  ) => {
    await setItem(id, status);
    if (status === "ready") await rec("publish", "prompt", id, n);
    else await refreshedAway(`publish-${id}`, n);
    await syncAt(n);
    const before = await dump();
    await syncAt(n + 0.5);
    expect(await dump()).toEqual(before);
    const row = await action(key);
    expect(row.contentItemId).toBe(id);
    return row.status;
  };

  it("follows one article from its write recommendation to later items", async () => {
    await rec("write", "prompt", null);
    await syncAt(2);
    await userSets(ARTICLE, "open", 3);
    await item("article", "draft");
    await refreshedAway(WRITE, 4);
    expect(await advance(ARTICLE, "article", "draft", 5)).toBe("in_progress");
    expect(await advance(ARTICLE, "article", "ready", 7)).toBe("in_progress");
    expect(await sources(ARTICLE)).toHaveLength(2);
    expect(await advance(ARTICLE, "article", "published", 9)).toBe("done");

    // A revision and a second article share its prompt, not its action.
    await item("revision", "draft", "article");
    await advance("content:item:revision", "revision", "ready", 11);
    await advance("content:item:revision", "revision", "published", 13);
    await item("second", "draft");
    await advance("content:item:second", "second", "ready", 15);
    await advance("content:item:second", "second", "published", 17);

    // With its optimize action kept, a revision is published under that one.
    const PAGE = "optimize:page:openseo.so/second";
    await rec("optimize", "prompt", "second", 18);
    await syncAt(19);
    await userSets(PAGE, "open", 20);
    await item("rework", "draft", "second");
    await refreshedAway("optimize-second", 21);
    expect(await advance(PAGE, "rework", "draft", 21)).toBe("in_progress");
    expect(await advance(PAGE, "rework", "ready", 23)).toBe("in_progress");
    expect(await advance(PAGE, "rework", "published", 25)).toBe("done");

    expect(await actions()).toHaveLength(4);
    for (const key of [ARTICLE, PAGE]) {
      expect(await moves(key)).toEqual([
        "in_progress:started",
        "done:resolved_automatically",
      ]);
    }
  });

  it("rates a page by what any of its open recommendations knows", async () => {
    await item("a", "published");
    await item("b", "published");
    await exec("UPDATE content_items SET publication_url = 'https://x.com/p'");
    await rec("optimize", null, "a");
    await rec("optimize", "prompt", "b");
    const PAGE = "optimize:page:x.com/p";

    await syncAt(2);
    expect(await action(PAGE)).toMatchObject({ factorDemand: 0.2 });

    // A closed recommendation says nothing about the open one.
    await personCloses("optimize-b", "dismissed", 3);
    await syncAt(4);
    expect(await action(PAGE)).toMatchObject({ factorDemand: null });
  });

  it("returns an action dismissed at its source once the priority rises, for good", async () => {
    await rec("write", "prompt", null);
    await syncAt(2);
    await personCloses(WRITE, "dismissed", 3);
    await syncAt(4);
    await syncAt(5);
    expect(await statuses()).toEqual({ [ARTICLE]: "dismissed" });

    await exec("UPDATE ai_prompt_overrides SET priority = 5");
    await syncAt(6);
    await syncAt(7);

    expect(await action(ARTICLE)).toMatchObject({
      returnReason: "opportunity_rose",
    });
    expect(await moves(ARTICLE)).toEqual([
      "dismissed:source_closed",
      "proposed:opportunity_rose",
    ]);
  });

  it.each(["ai_prompts", "content_recommendations"])(
    "keeps a completed action with its history when its row in %s is deleted",
    async (table) => {
      await rec("write", "prompt", null);
      await syncAt(2);
      await personCloses(WRITE, "done", 3);
      await syncAt(4);
      const snapshot = async () => {
        const {
          actions: [row],
          evidence,
          targets,
          events,
        } = await dump();
        return {
          action: [row.status, row.title, row.theme, row.doneAt],
          evidence: evidence.map((e) => [e.label, e.valueText, e.sampleSize]),
          targets: targets.map((t) => [t.label, t.targetKey]),
          events,
        };
      };
      const before = await snapshot();
      expect(before.action[0]).toBe("done");

      await exec(`DELETE FROM ${table}`);
      await syncAt(5);

      expect(await snapshot()).toEqual(before);
    },
  );
});

describe("a kept content action with a linked article", () => {
  const KEY = "content:user:own";

  /** Kept on day 2, after the analysis reported `signals` open signals. */
  const keep = async (signals: number) => {
    await item("article", "ready");
    await testDb.db.insert(growthActions).values(
      actionValues("own", {
        dedupeKey: KEY,
        origin: "user",
        status: "in_progress",
        contentItemId: "article",
        statusChangedAt: day(2),
      }),
    );
    if (signals === 0) return;
    await testDb.db.insert(growthActionSources).values({
      id: "signal",
      projectId: "project",
      actionId: "own",
      kind: "analysis_signal",
      state: "open",
      sourceKey: "signal:ai-gap:prompt",
      label: "Gap",
      lastSeenAt: day(1),
    });
  };
  const publish = (n: number) =>
    exec(
      `UPDATE content_items SET status = 'published', published_at = '${day(n)}'`,
    );

  it.each([
    // No finding says the problem is solved, so a first signal is not a return.
    ["no source", 0],
    // The signal lags behind, so its problem is not marked as solved.
    ["an open signal", 1],
  ])(
    "is done once it is published, with %s, and stays reopened",
    async (_, signals) => {
      await keep(signals);
      await syncAt(4);
      expect(await statuses()).toEqual({ [KEY]: "in_progress" });

      await publish(5);
      await syncAt(6);
      expect(await action(KEY)).toMatchObject({
        status: "done",
        doneAt: day(6),
        resolvedAutomatically: true,
        problemResolvedAt: null,
      });

      vi.setSystemTime(day(7));
      await changeStatus({
        projectId: "project",
        actionIds: ["own"],
        to: "open",
        actor: PERSON,
      });
      await syncAt(8);
      expect(await moves(KEY)).toEqual([
        "done:resolved_automatically",
        "open:reopened",
      ]);
    },
  );
});

describe("schema recommendations", () => {
  const SITE = "schema:Organization:site:openseo.so";

  it("stays dismissed until the markup passed and then failed again", async () => {
    await schema("first", "generate", null);
    await syncAt(2);
    await setStage("first", "dismissed", 3);
    await syncAt(4);
    expect(await statuses()).toEqual({ [SITE]: "dismissed" });

    await setStage("first", "resolved", 5);
    await syncAt(6);
    await schema("second", "generate", null, 7);
    await syncAt(8);

    expect(await moves(SITE)).toEqual([
      "dismissed:source_closed",
      "proposed:reappeared",
    ]);
  });

  it("is done when deployed and returns only after a resolution", async () => {
    await schema("first", "deploy", null);
    await syncAt(2);
    await userSets(SITE, "open", 3);

    const steps = [];
    for (const [stage, n] of [
      ["recheck", 4],
      ["deploy", 6],
      ["resolved", 8],
    ] as const) {
      await setStage("first", stage, n);
      await syncAt(n + 1);
      const { status, stillDetected, problemResolvedAt } = await action(SITE);
      steps.push([stage, status, stillDetected, problemResolvedAt]);
    }
    expect(steps).toEqual([
      ["recheck", "done", false, null],
      // The re-check failed.
      ["deploy", "done", true, null],
      ["resolved", "done", false, day(9)],
    ]);

    await schema("second", "generate", null, 10);
    await syncAt(11);
    expect(await action(SITE)).toMatchObject({
      returnReason: "reappeared",
      problemResolvedAt: null,
    });
    expect(await moves(SITE)).toEqual([
      "done:source_closed",
      "open:reappeared",
    ]);
  });

  it("completes an action only when its last open source is resolved", async () => {
    const PAGE = "schema:Article:openseo.so/a";
    await schema("bare", "deploy", "https://openseo.so/a");
    await schema("www", "deploy", "https://www.openseo.so/a");
    await syncAt(2);
    await userSets(PAGE, "open", 3);

    await setStage("bare", "resolved", 4);
    await syncAt(5);
    expect(await statuses()).toEqual({ [PAGE]: "open" });

    await setStage("www", "resolved", 6);
    await syncAt(7);
    expect(await statuses()).toEqual({ [PAGE]: "done" });

    // The same resolved sources must not undo a user's reopening.
    await userSets(PAGE, "open", 8);
    await syncAt(9);
    expect(await statuses()).toEqual({ [PAGE]: "open" });
  });

  it.each(["open", "dismissed"] as const)(
    "resolves nothing when the last unresolved source is deleted (%s)",
    async (status) => {
      const PAGE = "schema:Article:openseo.so/a";
      await schema("bare", "deploy", "https://openseo.so/a");
      await schema("www", "deploy", "https://www.openseo.so/a");
      await syncAt(2);
      await userSets(PAGE, status, 3);
      await setStage("bare", "resolved", 4);
      await syncAt(5);

      await exec("DELETE FROM schema_recommendations WHERE id = 'www'");
      await syncAt(6);

      expect(await action(PAGE)).toMatchObject({
        status,
        problemResolvedAt: null,
      });
    },
  );
});
