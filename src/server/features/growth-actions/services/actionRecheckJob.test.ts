import type { WorkflowStep } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  growthActions,
  growthActionSources,
  growthActionTargets,
  growthJobs,
  projects,
} from "@/db/schema";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type {
  ReadinessCheck,
  ReadinessOutcome,
} from "@/types/schemas/readiness";
import { runActionRecheckJob, settleRecheck } from "./actionRecheckJob";
import {
  actionValues,
  day,
  growthActionTestSupport,
} from "./growthActionTestSupport";

const { testDb, instanceStatus } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    instanceStatus: vi.fn<() => string>(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: async () => {},
      get: async () => ({ status: async () => ({ status: instanceStatus() }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const { exec, audit, action, moves, syncAt, userSets } =
  growthActionTestSupport(testDb);

const KEY = "technical:missing-title:openseo.so";
const html = (head: string, body = "<h1>Bikes</h1><p>We sell bikes.</p>") =>
  new Response(`<html><head>${head}</head><body>${body}</body></html>`, {
    headers: { "content-type": "text/html" },
  });
const shell = () =>
  html("", `<div id="root"></div><script src="/a.js"></script>`);
const unread = (reason: string) =>
  `https://www.openseo.so/b could not be checked. ${reason}`;
const titled = () => html("<title>Bikes</title>");
const untitled = () => html("");

/** What a page of the site answers; every page has a title by default. */
let answers: Partial<Record<string, () => Response | Promise<Response>>>;

const stepOf = (
  run: (fn: () => Promise<unknown>, name: string) => Promise<unknown>,
) =>
  ({
    do: (name: string, _config: unknown, fn: () => Promise<unknown>) =>
      run(fn, name),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
  }) as unknown as WorkflowStep;

/** A kept action about three pages without a title, found on day 1. */
async function keptAction() {
  await audit("a1", 1, { "missing-title": 3 });
  await syncAt(2);
  await userSets(KEY, "open", 3);
  vi.setSystemTime(day(4));
  return (await action(KEY)).id;
}

const claim = (actionId: string, recheckId: string) =>
  GrowthActionRepository.claimRecheck(
    "project",
    actionId,
    recheckId,
    new Date().toISOString(),
  );

async function recheck(actionId: string, step = stepOf((fn) => fn())) {
  expect(await claim(actionId, "recheck")).toBe(true);
  await runActionRecheckJob(
    { projectId: "project", actionId, subjectId: "recheck" },
    step,
  );
}

beforeEach(async () => {
  await testDb.seedProject();
  instanceStatus.mockReturnValue("running");
  answers = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({ Status: 0, Answer: [] });
      return (answers[url.pathname] ?? titled)();
    }),
  );
});

it("completes the action when no page reports the issue, and a sync keeps it done", async () => {
  // Every step runs again, as after a lost reply.
  await recheck(
    await keptAction(),
    stepOf(async (fn) => {
      await fn();
      return fn();
    }),
  );
  await syncAt(5);

  expect(await moves(KEY)).toEqual(["done:recheck_passed"]);
  expect(await action(KEY)).toMatchObject({
    status: "done",
    problemResolvedAt: day(4),
    recheckStatus: null,
    recheckOutcome: "resolved",
    recheckedAt: day(4),
  });
});

it("marks the problem of a done action resolved without a status change", async () => {
  const actionId = await keptAction();
  await userSets(KEY, "done", 3);
  await recheck(actionId);

  expect(await moves(KEY)).toEqual([]);
  expect(await action(KEY)).toMatchObject({
    status: "done",
    problemResolvedAt: day(4),
    recheckOutcome: "resolved",
  });
});

it.each([
  {
    name: "two pages still without a title",
    pages: { "/page-1": untitled, "/page-3": untitled },
    outcome: "still_detected",
    message: "Still detected on 2 pages.",
  },
  {
    name: "an unreadable page",
    pages: {
      "/page-1": untitled,
      "/page-2": () => new Response("", { status: 404 }),
    },
    outcome: "failed",
    message:
      "https://openseo.so/page-2 could not be checked. The page returned HTTP 404.",
  },
  {
    name: "a page that needs JavaScript",
    pages: {
      "/page-2": shell,
    },
    outcome: "failed",
    message:
      "https://openseo.so/page-2 could not be checked. The page needs JavaScript to show its content.",
  },
  {
    name: "a page that redirects to another page",
    pages: {
      "/page-2": () =>
        new Response(null, { status: 301, headers: { location: "/new" } }),
    },
    outcome: "failed",
    message:
      "https://openseo.so/page-2 could not be checked. The page now redirects to another page.",
  },
])("leaves the status alone for $name", async (example) => {
  answers = example.pages;
  await recheck(await keptAction());

  expect(await moves(KEY)).toEqual([]);
  expect(await action(KEY)).toMatchObject({
    status: "open",
    problemResolvedAt: null,
    recheckStatus: null,
    recheckOutcome: example.outcome,
    recheckMessage: example.message,
  });
});

it("fails when the audit behind the action is deleted before the job starts", async () => {
  const actionId = await keptAction();
  await exec("DELETE FROM audits");
  await recheck(actionId);

  expect(await action(KEY)).toMatchObject({
    status: "open",
    recheckOutcome: "failed",
    recheckMessage: "This issue can no longer be re-checked.",
  });
});

it("does not resolve over an audit that finished during the re-check", async () => {
  const actionId = await keptAction();
  answers["/page-3"] = async () => {
    await audit("a2", 4, { "missing-title": 5 });
    return titled();
  };
  await recheck(actionId);

  expect(await action(KEY)).toMatchObject({
    status: "open",
    problemResolvedAt: null,
    recheckOutcome: "failed",
  });
});

it("settles as failed when a step fails for good", async () => {
  const actionId = await keptAction();
  const failing = stepOf((fn, name) =>
    name === "page-1" ? Promise.reject(new Error("engine")) : fn(),
  );
  await expect(recheck(actionId, failing)).rejects.toThrow("engine");

  expect(await action(KEY)).toMatchObject({
    status: "open",
    recheckStatus: null,
    recheckOutcome: "failed",
    recheckMessage: "The re-check stopped before it finished. Try again.",
  });
});

it("keeps a live re-check, and clears a dead one so that a new one can start", async () => {
  const actionId = await keptAction();
  await claim(actionId, "first");
  await testDb.db.insert(growthJobs).values({
    id: "first",
    projectId: "project",
    kind: "actionRecheck",
    createdAt: day(4),
  });
  // Past the startup grace, so the instance's status decides.
  vi.setSystemTime(Date.parse(day(4)) + 5 * 60_000);

  await settleRecheck("project", actionId);
  expect(await claim(actionId, "second")).toBe(false);
  expect(await action(KEY)).toMatchObject({
    recheckId: "first",
    recheckStatus: "queued",
  });

  instanceStatus.mockReturnValue("errored");
  await settleRecheck("project", actionId);
  expect(await action(KEY)).toMatchObject({
    status: "open",
    recheckStatus: null,
    recheckOutcome: "failed",
  });
  expect(await testDb.db.select().from(growthJobs)).toEqual([]);
  expect(await claim(actionId, "second")).toBe(true);
});

describe("with only a readiness signal", () => {
  const NA = "The check does not apply to what the page shows now.";
  const LISTED = "<h1>Bikes</h1><p>We sell bikes.</p><ul><li>Red</li></ul>";
  const HOW_TO = `<script type="application/ld+json">
    {"@context":"https://schema.org","@type":"HowTo","step":[{"@type":"HowToStep"}]}</script>`;
  const listed = () => html("", LISTED);
  const marked = () => html(HOW_TO, "<h1>How to ride</h1><ol></ol>");

  /** A finished readiness audit: what one check said about each URL. */
  async function readiness(
    n: number,
    check: ReadinessCheck,
    outcomes: Record<string, ReadinessOutcome>,
  ) {
    await exec(`INSERT INTO readiness_audits
      (id, project_id, status, url_count, created_by, created_at, completed_at)
      VALUES ('r${n}', 'project', 'completed', 1, 'user', '${day(n)}', '${day(n)}')`);
    for (const [url, outcome] of Object.entries(outcomes)) {
      await exec(`INSERT INTO readiness_results (id, audit_id, url, status)
        VALUES ('${n}:${url}', 'r${n}', '${url}', 'checked');
        INSERT INTO readiness_checks (result_id, "check", outcome)
        VALUES ('${n}:${url}', '${check}', '${outcome}')`);
    }
  }

  /** A kept action the analysis raised for one check. */
  async function signalAction(check: ReadinessCheck) {
    await testDb.db.insert(growthActions).values(
      actionValues("own", {
        type: "technical",
        origin: "analysis",
        status: "open",
      }),
    );
    await testDb.db.insert(growthActionSources).values({
      id: "signal",
      projectId: "project",
      actionId: "own",
      kind: "analysis_signal",
      state: "open",
      sourceKey: `signal:readiness:${check}:openseo.so`,
      label: check,
      lastSeenAt: day(1),
    });
    vi.setSystemTime(day(4));
  }
  const TWO_FAIL = {
    "https://openseo.so/a": "fail",
    "https://www.openseo.so/b": "fail",
  } as const;

  it("completes the action when every failing page of the host passes", async () => {
    await readiness(1, "structure", {
      ...TWO_FAIL,
      "https://openseo.so/passes": "pass",
      "https://other.example/fails": "fail",
    });
    await signalAction("structure");
    answers = { "/a": listed, "/b": listed };
    await recheck("own");
    await syncAt(5);

    expect(await moves("own")).toEqual(["done:recheck_passed"]);
    expect(await action("own")).toMatchObject({
      status: "done",
      problemResolvedAt: day(4),
      recheckOutcome: "resolved",
    });
  });

  it.each<{
    name: string;
    check?: ReadinessCheck;
    passing?: () => Response;
    b: () => Response;
    outcome?: string;
    message: string;
  }>([
    {
      name: "a page still fails",
      b: titled,
      outcome: "still_detected",
      message: "Still detected on 1 page.",
    },
    {
      name: "the check no longer applies to a page",
      check: "howto",
      passing: marked,
      b: listed,
      message: unread(NA),
    },
    {
      name: "a page needs JavaScript",
      b: shell,
      message: unread("The page needs JavaScript to show its content."),
    },
    {
      name: "a page redirects to another page",
      b: () => new Response(null, { status: 301, headers: { location: "/a" } }),
      message: unread("The page now redirects to another page."),
    },
    {
      name: "a page is too large to read in full",
      b: () => html("", LISTED + " ".repeat(1024 * 1024)),
      message: unread("The page is too large to read in full."),
    },
  ])(
    "leaves the status alone when $name",
    async ({ check = "structure", passing = listed, b, ...expected }) => {
      await readiness(1, check, TWO_FAIL);
      await signalAction(check);
      answers = { "/a": passing, "/b": b };
      await recheck("own");

      expect(await action("own")).toMatchObject({
        status: "open",
        problemResolvedAt: null,
        recheckOutcome: expected.outcome ?? "failed",
        recheckMessage: expected.message,
      });
    },
  );

  it("judges the style in the project's language", async () => {
    await testDb.db.update(projects).set({ languageCode: "de" });
    await readiness(1, "style", { "https://www.openseo.so/b": "fail" });
    await signalAction("style");
    answers["/b"] = () => html("", `<p>${"We sell bikes. ".repeat(20)}</p>`);
    await recheck("own");

    expect(await action("own")).toMatchObject({
      recheckOutcome: "failed",
      recheckMessage: unread(NA),
    });
  });

  it("does not resolve past a page of the action that has no verdict any more", async () => {
    await readiness(1, "howto", TWO_FAIL);
    await readiness(2, "howto", { "https://www.openseo.so/b": "na" });
    await signalAction("howto");
    await testDb.db.insert(growthActionTargets).values({
      id: "b",
      actionId: "own",
      kind: "page",
      targetKey: "openseo.so/b",
      label: "b",
      url: "https://www.openseo.so/b",
    });
    answers = { "/a": marked, "/b": listed };
    await recheck("own");

    expect(await action("own")).toMatchObject({
      status: "open",
      recheckOutcome: "failed",
      recheckMessage: unread(NA),
    });
  });

  it("does not resolve over a readiness check that finished during the re-check", async () => {
    await readiness(1, "structure", TWO_FAIL);
    await signalAction("structure");
    answers = {
      "/a": listed,
      "/b": async () => {
        // The same pages again, so only its date tells the two apart.
        await readiness(4, "structure", TWO_FAIL);
        return listed();
      },
    };
    await recheck("own");

    expect(await action("own")).toMatchObject({
      status: "open",
      problemResolvedAt: null,
      recheckOutcome: "failed",
      recheckMessage: "The findings changed during the re-check. Try again.",
    });
  });
});
