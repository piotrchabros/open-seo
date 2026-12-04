import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  contentItems,
  contentTopics,
  contentVersions,
  growthActionEvents,
  growthActions,
  growthActionTargets,
} from "@/db/schema";
import {
  actionValues,
  day,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { generateArticleTool } from "./content-tools";
import { runActionStepTool } from "./run-action-step-tool";
import { makeToolContext } from "./tool-test-support";

const { testDb, createWorkflow, getOpenRouterAccess } = await vi.hoisted(
  async () => {
    const { createTestDb } = await import("@/db/testDb");
    return {
      testDb: await createTestDb(),
      createWorkflow:
        vi.fn<(job: { params: { kind: string; itemId?: string } }) => void>(),
      getOpenRouterAccess: vi.fn(),
    };
  },
);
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
// No model is called; the modules only have to load.
vi.mock("ai", () => ({
  generateText: vi.fn(),
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess,
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

const { exec, action, syncAt, userSets } = growthActionTestSupport(testDb);
const PAGE = "https://openseo.so/page";
const fetchMock = vi.fn<(input: string | URL | Request) => Promise<Response>>();

beforeEach(async () => {
  getOpenRouterAccess.mockReturnValue({ apiKey: "key" });
  await testDb.seedProject();
  vi.setSystemTime(day(4));
  fetchMock.mockImplementation(async (input) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname === "cloudflare-dns.com")
      return Response.json({ Status: 0, Answer: [] });
    // An inconclusive key file check lets the submission go ahead.
    return new Response("", {
      status: hostname === "www.bing.com" ? 200 : 503,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
});

async function indexingAction() {
  await testDb.db
    .insert(growthActions)
    .values(
      actionValues("own", { type: "indexing", origin: "user", status: "open" }),
    );
  await testDb.db.insert(growthActionTargets).values({
    id: "page",
    actionId: "own",
    kind: "page",
    targetKey: PAGE,
    label: PAGE,
    url: PAGE,
  });
  return "own";
}

async function schemaAction() {
  const key = "schema:Organization:site:openseo.so";
  await exec(`INSERT INTO schema_checks (id, project_id, mode, root_url, domain, status, created_at)
    VALUES ('old', 'project', 'page', 'https://openseo.so/', 'openseo.so', 'completed', '${day(1)}');
    INSERT INTO schema_recommendations (id, project_id, domain, schema_type, scope,
      stage, priority, reason_key, source_check_id, created_at, updated_at)
    VALUES ('rec', 'project', 'openseo.so', 'Organization', 'site', 'deploy', 5,
      'missing_organization', 'old', '${day(1)}', '${day(1)}')`);
  await syncAt(2);
  await userSets(key, "open", 3);
  vi.setSystemTime(day(4));
  return (await action(key)).id;
}

it.each([
  {
    name: "submit_indexing",
    step: "submit_indexing" as const,
    seed: indexingAction,
    effect: "visible to search engines",
    url: PAGE,
    outside: fetchMock,
  },
  {
    name: "a schema recheck",
    step: "recheck" as const,
    seed: schemaAction,
    effect: "rendering credits",
    url: "https://openseo.so/",
    outside: createWorkflow,
  },
])(
  "only shows the effect of $name until it is confirmed",
  async ({ step, seed, effect, url, outside }) => {
    const actionId = await seed();
    const run = (confirm?: boolean) =>
      runActionStepTool.handler(
        { projectId: "project", actionId, step, confirm },
        makeToolContext({ organizationId: "organization" }),
      );

    const preview = await run();
    expect(preview.structuredContent).toMatchObject({
      executed: false,
      urls: [url],
      result: null,
    });
    const text = preview.content?.[0];
    expect(text?.type === "text" && text.text).toContain(effect);
    expect(createWorkflow).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // The same call runs with the flag, so only the missing flag held it back.
    expect((await run(true)).structuredContent).toMatchObject({
      executed: true,
    });
    expect(outside).toHaveBeenCalled();
  },
);

describe("generate_article with an actionId", () => {
  const generate = () =>
    generateArticleTool.handler(
      { projectId: "project", actionId: "own" },
      makeToolContext({
        organizationId: "organization",
        clientLabel: "Claude Desktop",
      }),
    );
  const articleJobs = () =>
    createWorkflow.mock.calls.filter(
      ([{ params }]) => params.kind === "articleGeneration",
    );

  beforeEach(async () => {
    await testDb.db
      .insert(growthActions)
      .values(actionValues("own", { origin: "user", status: "open" }));
    await testDb.db.insert(contentTopics).values({
      id: "topic",
      projectId: "project",
      name: "Topic",
      origin: "user",
      recommendation: "new_page",
      reasonKey: "not_scored",
      score: 50,
      actionId: "own",
      createdAt: day(1),
      updatedAt: day(1),
    });
  });

  it("writes the topic's article through its action", async () => {
    const { itemId } = (await generate()).structuredContent;

    const [row] = await testDb.db.select().from(growthActions);
    expect(row.contentItemId).toBe(itemId);
    const [brief] = await testDb.db
      .select()
      .from(contentVersions)
      .where(eq(contentVersions.kind, "brief"));
    expect(brief.bodyMarkdown).toContain("None found.");
    const [started] = await testDb.db
      .select()
      .from(growthActionEvents)
      .where(eq(growthActionEvents.toStatus, "in_progress"));
    expect(started).toMatchObject({
      reason: "started",
      actorKind: "mcp",
      actorLabel: "Claude Desktop",
    });
    expect(articleJobs()).toHaveLength(1);
    expect(articleJobs()[0][0].params.itemId).toBe(itemId);
  });

  it("retries a failed generation on the same item, but refuses once it has text", async () => {
    const { itemId } = (await generate()).structuredContent;
    const setItem = (values: Partial<typeof contentItems.$inferInsert>) =>
      testDb.db
        .update(contentItems)
        .set(values)
        .where(eq(contentItems.id, itemId));

    await setItem({ generationStatus: "failed" });
    expect((await generate()).structuredContent.itemId).toBe(itemId);

    await setItem({ generationStatus: null });
    await testDb.db.insert(contentVersions).values({
      id: "edit",
      itemId,
      kind: "edited",
      bodyMarkdown: "Text.",
      createdBy: "user",
      createdAt: day(4),
    });
    await expect(generate()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(articleJobs()).toHaveLength(2);
  });

  it("creates nothing without a key", async () => {
    getOpenRouterAccess.mockReturnValue(null);

    await expect(generate()).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });

    expect(await testDb.db.select().from(contentItems)).toEqual([]);
    expect((await action("own")).status).toBe("open");
  });
});

describe("generate_article with a topicId", () => {
  const generate = (documentIds?: string[]) =>
    generateArticleTool.handler(
      {
        projectId: "project",
        topicId: "topic",
        title: "Running shoes: a practical guide",
        keyword: "running shoes",
        documentIds,
      },
      makeToolContext({ organizationId: "organization" }),
    );

  beforeEach(async () => {
    await testDb.db.insert(contentTopics).values({
      id: "topic",
      projectId: "project",
      name: "Topic",
      origin: "user",
      recommendation: "new_page",
      reasonKey: "not_scored",
      score: 50,
      createdAt: day(1),
      updatedAt: day(1),
    });
  });

  it("writes the title linked to the topic with the keyword as focus keyphrase", async () => {
    const { itemId } = (await generate()).structuredContent;

    expect(await testDb.db.select().from(contentItems)).toEqual([
      expect.objectContaining({
        id: itemId,
        topicId: "topic",
        focusKeyphrase: "running shoes",
      }),
    ]);
    expect(createWorkflow.mock.calls[0]?.[0]?.params).toMatchObject({ itemId });
  });

  it("leaves no article when a document is unknown", async () => {
    await expect(generate(["missing"])).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(await testDb.db.select().from(contentItems)).toEqual([]);
  });
});
