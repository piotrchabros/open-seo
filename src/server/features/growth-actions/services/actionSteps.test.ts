/* eslint-disable max-lines -- every step an action can run is covered in this one spec, matching actionSteps.ts */
import type { WorkflowStep } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiSources,
  brandAnalysisRuns,
  brandAnalysisStatements,
  contentItems,
  growthActionSources,
  growthActions,
  growthActionTargets,
  growthSettings,
  projectContextSections,
  schemaChecks,
} from "@/db/schema";
import { runSchemaCheckJob } from "@/server/features/schema-markup/services/schemaCheckJob";
import { JS_SHELL_ERROR } from "@/server/lib/readiness/renderShell";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import type { GrowthActionType } from "@/types/schemas/growthActions";
import { GrowthActionService } from "./GrowthActionService";
import {
  actionValues,
  day,
  growthActionTestSupport,
} from "./growthActionTestSupport";

const { testDb, createWorkflow, generateText } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    createWorkflow:
      vi.fn<(options: { params: GrowthJobPayload }) => Promise<void>>(),
    generateText: vi.fn(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: createWorkflow,
      get: async () => ({ status: async () => ({ status: "running" }) }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Self-hosted, so the allowance and credit gates are no-ops.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
  usesBetterAuthServer: async () => false,
}));
// With a key, so only the skipped proposal keeps the model from being called.
vi.mock("ai", () => ({
  generateText,
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

const support = growthActionTestSupport(testDb);
const { exec, audit, action, moves, syncAt, userSets } = support;

const customer = {
  organizationId: "organization",
  projectId: "project",
  userId: "user",
  userEmail: "user@example.com",
};
const actor = { kind: "user", userId: "user", label: null } as const;

const getAction = (actionId: string) =>
  GrowthActionService.getAction({ projectId: "project", actionId });

/** An open action a person made, with the given page targets. */
async function openAction(type: GrowthActionType, urls: string[] = []) {
  await testDb.db
    .insert(growthActions)
    .values(actionValues("own", { type, origin: "user", status: "open" }));
  for (const url of urls) {
    await testDb.db.insert(growthActionTargets).values({
      id: url,
      actionId: "own",
      kind: "page",
      targetKey: url,
      label: url,
      url,
    });
  }
}

const fetchMock = vi.fn<(input: string | URL | Request) => Promise<Response>>();
/** What a page of the site answers. */
let site: (path: string) => Response;

beforeEach(async () => {
  await testDb.seedProject();
  vi.setSystemTime(day(4));
  site = () => new Response("", { status: 404 });
  fetchMock.mockImplementation(async (input) => {
    const { hostname, pathname } = new URL(
      input instanceof Request ? input.url : input,
    );
    if (hostname === "cloudflare-dns.com")
      return Response.json({ Status: 0, Answer: [] });
    return hostname === "www.bing.com" ? new Response("") : site(pathname);
  });
  vi.stubGlobal("fetch", fetchMock);
});

it("leaves one content item for two concurrent starts, without a model call", async () => {
  await openAction("content");
  const start = () =>
    GrowthActionService.startActionContent({
      customer,
      actionId: "own",
      actor,
    });

  const [first, second] = await Promise.all([start(), start()]);

  expect(second).toEqual(first);
  const items = await testDb.db.select().from(contentItems);
  expect(items.map((item) => item.id)).toEqual([first.itemId]);
  expect(await moves("own")).toEqual(["in_progress:started"]);
  expect(generateText).not.toHaveBeenCalled();
  // It must not offer to pay for the same content again.
  expect((await getAction("own")).nextStep?.tool).toBeNull();
});

describe("submitActionIndexing", () => {
  const ITEM = "https://openseo.so/item";
  const PAGE = "https://openseo.so/page";
  const FOREIGN = "https://other.example/";
  const submit = (confirmed: boolean) =>
    GrowthActionService.submitActionIndexing({
      customer,
      actionId: "own",
      urls: [ITEM, PAGE, FOREIGN],
      confirmed,
      actor,
    });

  beforeEach(async () => {
    await openAction("indexing", [ITEM, PAGE, FOREIGN]);
    await exec(`INSERT INTO content_items (id, project_id, origin, title, status,
        publication_url, author_id, created_at, updated_at)
      VALUES ('item', 'project', 'title', 'Item', 'published', '${ITEM}', 'user',
        '${day(1)}', '${day(1)}')`);
  });

  it("sends nothing without the confirmation", async () => {
    await expect(submit(false)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await moves("own")).toEqual([]);
  });

  it("submits content items and plain pages, and reports the rest by URL", async () => {
    // An inconclusive key file check lets the submission go ahead.
    site = () => new Response("", { status: 503 });
    expect(await submit(true)).toEqual({
      submitted: 2,
      skipped: [FOREIGN],
      errors: [],
    });
    const [item] = await testDb.db.select().from(contentItems);
    expect(item.indexState).toBe("submitted");
    expect(await moves("own")).toEqual(["in_progress:started"]);
  });
});

describe("technical", () => {
  const KEY = "technical:missing-title:openseo.so";
  async function keptAction(pages: number) {
    await audit("a1", 1, { "missing-title": pages });
    await syncAt(2);
    await userSets(KEY, "open", 3);
    vi.setSystemTime(day(4));
    return (await action(KEY)).id;
  }

  it("refuses a second re-check while one is live", async () => {
    const actionId = await keptAction(2);
    const recheck = () =>
      GrowthActionService.recheckAction({ customer, actionId });

    expect(await recheck()).toEqual({ started: true });
    await expect(recheck()).rejects.toMatchObject({ code: "CONFLICT" });

    expect((await getAction(actionId)).recheck.status).toBe("queued");
    expect(
      createWorkflow.mock.calls.filter(
        ([{ params }]) => params.kind === "actionRecheck",
      ),
    ).toHaveLength(1);
  });

  it("lets a person start again after a re-check hung for an hour", async () => {
    const actionId = await keptAction(2);
    const recheck = () =>
      GrowthActionService.recheckAction({ customer, actionId });
    expect(await recheck()).toEqual({ started: true });

    // The mocked workflow instance still reports "running".
    vi.setSystemTime(Date.now() + 61 * 60_000);

    expect(await recheck()).toEqual({ started: true });
  });

  it("does not sync while a re-check is live", async () => {
    const actionId = await keptAction(2);
    await GrowthActionService.recheckAction({ customer, actionId });
    const syncedAt = async () =>
      (await testDb.db.select().from(growthSettings))[0]?.actionsSyncedAt;
    const before = await syncedAt();
    expect(before).toBe(day(2));

    vi.setSystemTime(Date.now() + 5_000);
    const { recheck } = await getAction(actionId);

    expect(recheck.status).toBe("queued");
    expect(await syncedAt()).toBe(before);
  });

  it("offers a new audit instead of a re-check for more than 50 pages", async () => {
    const { nextStep } = await getAction(await keptAction(51));
    expect(nextStep).toMatchObject({
      tool: null,
      step: null,
      details: { totalUrls: 51, canRecheck: false },
    });
    expect(nextStep?.effect).toContain("run a new site audit");
  });

  describe("with only an analysis signal", () => {
    /** A kept action, and one check that fails on `failing` pages and passes on others. */
    async function signalAction(signal: string, failing = 0, passing = 0) {
      await openAction("technical");
      await testDb.db.insert(growthActionSources).values({
        id: "signal",
        projectId: "project",
        actionId: "own",
        kind: "analysis_signal",
        state: "open",
        sourceKey: `signal:${signal}:openseo.so`,
        label: signal,
        lastSeenAt: day(3),
      });
      await exec(`INSERT INTO readiness_audits (id, project_id, status, url_count, created_by, created_at, completed_at)
        VALUES ('r1', 'project', 'completed', 1, 'user', '${day(1)}', '${day(1)}');
        WITH RECURSIVE pages(n) AS
          (SELECT 1 UNION ALL SELECT n + 1 FROM pages WHERE n < ${failing + passing})
        INSERT INTO readiness_results (id, audit_id, url, status)
        SELECT n, 'r1', 'https://openseo.so/' || n, 'checked' FROM pages;
        INSERT INTO readiness_checks (result_id, "check", outcome)
        SELECT id, '${signal.split(":")[1]}', iif(CAST(id AS INTEGER) <= ${failing}, 'fail', 'pass')
        FROM readiness_results`);
    }
    const recheck = () =>
      GrowthActionService.recheckAction({ customer, actionId: "own" });

    it("offers a free re-check of the pages that fail the readiness check", async () => {
      await signalAction("readiness:structure", 50, 449);
      expect((await getAction("own")).nextStep).toMatchObject({
        step: "recheck",
        requiresConfirmation: false,
        details: {
          issueType: "readiness-structure",
          totalUrls: 50,
          howToFix: "steps",
          canRecheck: true,
        },
      });
      expect(await recheck()).toEqual({ started: true });
    });

    const RUN_AGAIN =
      "Fix it, run a new AI readiness check, then run the growth analysis again.";
    it.each([
      {
        name: "more than 50 failing pages",
        signal: "readiness:structure",
        failing: 51,
        passing: 0,
        effect: RUN_AGAIN,
      },
      {
        name: "a list of results that is cut off",
        signal: "readiness:structure",
        failing: 1,
        passing: 499,
        effect: RUN_AGAIN,
      },
      {
        name: "the crawl check",
        signal: "readiness:crawl",
        failing: 1,
        passing: 0,
        effect: "Fix it, then mark the action done.",
      },
      {
        name: "errors AI bots get",
        signal: "bot-errors:4xx",
        failing: 1,
        passing: 0,
        effect:
          "Follow the steps, then check AI traffic and mark the action done.",
      },
    ])(
      "offers no re-check for $name",
      async ({ signal, failing, passing, effect }) => {
        await signalAction(signal, failing, passing);
        expect((await getAction("own")).nextStep).toMatchObject({
          tool: null,
          step: null,
          details: null,
          effect,
        });
        await expect(recheck()).rejects.toThrow(
          "A page check cannot confirm this issue.",
        );
      },
    );
  });
});

const html = (head: string, body = "<h1>Home</h1><p>We build SEO tools.</p>") =>
  new Response(
    `<html><head><title>Home</title>${head}</head><body>${body}</body></html>`,
    { headers: { "content-type": "text/html" } },
  );
const marked = () =>
  html(`<script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Organization","name":"OpenSEO"}</script>`);

describe("schema", () => {
  const KEY = "schema:Organization:site:openseo.so";
  const step = {
    do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
  } as unknown as WorkflowStep;

  async function runQueuedCheck() {
    const params = createWorkflow.mock.lastCall?.[0].params;
    if (params?.kind !== "schemaCheck") throw new Error("no check queued");
    await runSchemaCheckJob(params, step);
  }

  /** Re-checks an open Organization action and runs the check to its end. */
  async function recheck() {
    await exec(`INSERT INTO schema_checks (id, project_id, mode, root_url, domain, status, created_at)
      VALUES ('old', 'project', 'page', 'https://openseo.so/', 'openseo.so', 'completed', '${day(1)}');
      INSERT INTO schema_recommendations (id, project_id, domain, schema_type, scope,
        stage, priority, reason_key, source_check_id, created_at, updated_at)
      VALUES ('rec', 'project', 'openseo.so', 'Organization', 'site', 'deploy', 5,
        'missing_organization', 'old', '${day(1)}', '${day(1)}')`);
    await syncAt(2);
    await userSets(KEY, "open", 3);
    vi.setSystemTime(day(4));
    const actionId = (await action(KEY)).id;
    await GrowthActionService.recheckAction({
      customer,
      actionId,
      confirmed: true,
    });
    await runQueuedCheck();
    return getAction(actionId);
  }

  it("completes the action when the check finds the markup", async () => {
    site = marked;
    expect(await recheck()).toMatchObject({
      status: "done",
      recheck: { status: null, outcome: "resolved" },
    });
  });

  it("keeps the status and shows the reason when the page cannot be read", async () => {
    expect(await recheck()).toMatchObject({
      status: "open",
      recheck: {
        status: null,
        outcome: "failed",
        message:
          "https://openseo.so/ could not be checked. The page returned HTTP 404.",
      },
    });
  });

  describe("with only an analysis signal", () => {
    const HOME = "https://openseo.so/";
    const ABOUT = "https://openseo.so/about";

    /** A kept Organization action that only the readiness signal reports. */
    async function signalAction(urls: string[]) {
      await openAction("schema", urls);
      await testDb.db.update(growthActions).set({ dedupeKey: KEY });
      await testDb.db.insert(growthActionSources).values({
        id: "signal",
        projectId: "project",
        actionId: "own",
        kind: "analysis_signal",
        state: "open",
        sourceKey: "signal:readiness-schema:Organization:openseo.so",
        label: "Organization",
        lastSeenAt: day(3),
      });
    }
    const recheckSignal = (confirmed?: boolean) =>
      GrowthActionService.recheckAction({
        customer,
        actionId: "own",
        confirmed,
      });

    it("completes the action once the confirmed check finds the markup on every page", async () => {
      site = marked;
      await signalAction([HOME, ABOUT]);
      expect((await getAction("own")).nextStep).toMatchObject({
        step: "recheck",
        requiresConfirmation: true,
        details: {
          recommendationId: null,
          schemaType: "Organization",
          url: ABOUT,
        },
      });

      await expect(recheckSignal()).rejects.toThrow("Confirm the re-check");
      expect(createWorkflow).not.toHaveBeenCalled();

      await recheckSignal(true);
      await runQueuedCheck();
      expect(await getAction("own")).toMatchObject({
        status: "done",
        recheck: { status: null, outcome: "resolved" },
      });
      await syncAt(5);
      expect(await moves(KEY)).toEqual(["done:recheck_passed"]);
      expect((await action(KEY)).problemResolvedAt).toBe(day(4));
    });

    it.each([
      {
        name: "one page is missing",
        home: () => new Response("", { status: 404 }),
        outcome: "failed",
        message: `${HOME} could not be checked. The page returned HTTP 404.`,
      },
      {
        name: "one page needs JavaScript",
        home: () =>
          html("", `<div id="root"></div><script src="/a.js"></script>`),
        outcome: "failed",
        message: `${HOME} could not be checked. ${JS_SHELL_ERROR}`,
      },
      {
        name: "one page has no markup",
        home: () => html(""),
        outcome: "still_detected",
        message: "The Organization markup is still missing or incomplete.",
      },
      {
        name: "one page redirects to another page",
        home: () => Response.redirect("https://openseo.so/new", 301),
        outcome: "failed",
        message: `${HOME} could not be checked. The page redirects to https://openseo.so/new.`,
      },
    ])("keeps the status when $name", async ({ home, outcome, message }) => {
      site = (path) => (path === "/" ? home() : marked());
      await signalAction([HOME, ABOUT]);
      await recheckSignal(true);
      await runQueuedCheck();

      expect(await getAction("own")).toMatchObject({
        status: "open",
        recheck: { status: null, outcome, message },
      });
      expect((await action(KEY)).problemResolvedAt).toBeNull();
    });

    it.each([
      {
        name: "an analysis added a page that was not read",
        change: () =>
          testDb.db.insert(growthActionTargets).values({
            id: "new",
            actionId: "own",
            kind: "page",
            targetKey: "new",
            label: "new",
            url: "https://openseo.so/team/about",
          }),
        message: "https://openseo.so/team/about could not be checked.",
      },
      {
        name: "the problem was reported again after the check started",
        change: () =>
          testDb.db.update(growthActionSources).set({ lastSeenAt: day(5) }),
        message:
          "The problem was reported again during the re-check. Try again.",
      },
      {
        name: "the check stopped after it read the pages",
        change: () => testDb.db.update(schemaChecks).set({ status: "failed" }),
        message: "The check stopped before it finished. Try again.",
      },
    ])("keeps the status when $name", async ({ change, message }) => {
      site = marked;
      await signalAction([HOME, ABOUT]);
      await recheckSignal(true);
      await runQueuedCheck();
      await change();

      expect(await getAction("own")).toMatchObject({
        status: "open",
        recheck: { status: null, outcome: "failed", message },
      });
    });

    it("offers a new readiness check when one check cannot read every page", async () => {
      await signalAction([ABOUT, "https://openseo.so/team/about"]);

      const { nextStep } = await getAction("own");
      expect(nextStep).toMatchObject({
        tool: null,
        step: null,
        details: { schemaType: "Organization" },
      });
      expect(nextStep?.effect).toContain("run a new AI readiness check");
      await expect(recheckSignal(true)).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
      });
    });
  });
});

it("shows a facts action the newest answer that names the brand, with its sources", async () => {
  await support.seedPrompt();
  await support.seedAnswers(1, [{ mentioned: true, cited: false }]);
  await support.seedAnswers(2, [{ mentioned: true, cited: false }]);
  await support.seedAnswers(3, [{ mentioned: false, cited: true }]);
  await testDb.db.insert(aiSources).values(
    ["answer-1-0", "answer-2-0"].map((id) => ({
      id,
      observationId: id,
      url: `https://a.example/${id}`,
      domain: "a.example",
      position: 1,
    })),
  );
  await openAction("facts");
  await testDb.db.insert(growthActionTargets).values({
    id: "prompt",
    actionId: "own",
    kind: "prompt",
    targetKey: "prompt",
    label: "Which SEO tools?",
    promptId: "prompt",
  });

  const { nextStep } = await getAction("own");
  expect(nextStep?.details).toMatchObject({
    kind: "facts",
    answer: { observationId: "answer-2-0" },
    sources: [{ url: "https://a.example/answer-2-0" }],
  });
});

it("shows a brand statement action its exact statement, its own answer, its sources and the conflicting section", async () => {
  await support.seedPrompt();
  await support.seedAnswers(1, [{ mentioned: true, cited: false }]);
  await support.seedAnswers(2, [{ mentioned: true, cited: false }]);
  await testDb.db.insert(aiSources).values({
    id: "source",
    observationId: "answer-1-0",
    url: "https://a.example/old",
    domain: "a.example",
    position: 1,
  });
  await testDb.db.insert(brandAnalysisRuns).values({
    id: "analysis",
    projectId: "project",
    status: "completed",
    windowStart: day(0),
    windowEnd: day(3),
    createdBy: "user",
    createdAt: day(3),
  });
  await testDb.db.insert(brandAnalysisStatements).values({
    id: "statement",
    runId: "analysis",
    observationId: "answer-1-0",
    statement: "OpenSEO costs $99 a month.",
    conflictsWith: "positioning",
    explanation: "OpenSEO is free to self-host.",
  });
  await testDb.db.insert(projectContextSections).values({
    projectId: "project",
    key: "positioning",
    content: "Free and open source.",
    updatedBy: "user",
  });
  await openAction("facts");
  await testDb.db.insert(growthActionSources).values({
    id: "statement-source",
    projectId: "project",
    actionId: "own",
    kind: "brand_statement",
    state: "open",
    sourceKey: "statement:prompt:positioning",
    label: "Positioning",
    lastSeenAt: day(3),
    brandStatementId: "statement",
  });

  const { nextStep } = await getAction("own");
  expect(nextStep?.details).toMatchObject({
    kind: "facts",
    statement: { title: "OpenSEO costs $99 a month." },
    answer: { observationId: "answer-1-0" },
    sources: [{ url: "https://a.example/old" }],
    conflictsWith: {
      label: "Positioning",
      content: "Free and open source.",
    },
  });
});
