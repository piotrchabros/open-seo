import { beforeEach, expect, it, vi } from "vitest";
import { growthActions, growthActionTargets } from "@/db/schema";
import {
  actionValues,
  day,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { runActionStepTool } from "./run-action-step-tool";
import { makeToolContext } from "./tool-test-support";

const { testDb, createWorkflow } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb(), createWorkflow: vi.fn() };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: createWorkflow },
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

const { exec, action, syncAt, userSets } = growthActionTestSupport(testDb);
const PAGE = "https://openseo.so/page";
const fetchMock = vi.fn<(input: string | URL | Request) => Promise<Response>>();

beforeEach(async () => {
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
