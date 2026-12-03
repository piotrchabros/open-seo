import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { isNotNull } from "drizzle-orm";
import { sort } from "remeda";
import { growthActionEvents } from "@/db/schema";
import { syncActions } from "@/server/features/growth-actions/services/syncActions";
import {
  SYSTEM_ACTOR,
  type ActionActor,
} from "@/server/features/growth-actions/types";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import { SchemaMarkupService } from "./SchemaMarkupService";
import { runSchemaCheckJob } from "./schemaCheckJob";
import type { finalizeHold, holdCredits } from "@/server/billing/subscription";
import type { RenderUsage } from "@/shared/audit-rendering";

const { testDb, createWorkflow, mocks } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    mocks: {
      renderPage:
        vi.fn<
          (
            url: string,
            options: { usage: RenderUsage },
          ) => Promise<{ html: string }>
        >(),
      holdCredits: vi.fn<typeof holdCredits>(),
      finalizeHold: vi.fn<typeof finalizeHold>(),
    },
    createWorkflow:
      vi.fn<
        (options: { id: string; params: GrowthJobPayload }) => Promise<void>
      >(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: {
      create: createWorkflow,
      // No test runs a real workflow, so the engine never knows the instance.
      get: async () => {
        throw new Error("instance not found");
      },
    },
    BROWSER: {},
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => true,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/billing/subscription", () => ({
  getPaidPlanId: async () => null,
  getOrCreateOrganizationCustomer: async () => ({ id: "customer" }),
  getUsageCreditsRemaining: async () => ({
    monthlyRemaining: 1_000,
    topupRemaining: 0,
  }),
  holdCredits: mocks.holdCredits,
  finalizeHold: mocks.finalizeHold,
}));
vi.mock("@/server/lib/audit/rendered-page", () => ({
  RenderedPageService: { renderPage: mocks.renderPage },
}));
// The project has no site audit, so a site check discovers its own pages.
vi.mock("@/server/features/audit/repositories/AuditRepository", () => ({
  AuditRepository: { getLatestAuditForProject: async () => undefined },
}));
vi.mock("@/server/lib/posthog", () => ({ captureServerEvent: vi.fn() }));
vi.mock("@/server/email/onboarding-drip", () => ({
  sendCreditsExhaustedEvent: vi.fn(),
}));

const page = (head: string) => `<html lang="en"><head><title>Home</title>${head}
</head><body><h1>Home</h1><p>We sell bikes. Bikes are fun to ride.</p>
<a href="https://a.example.org/x">A</a></body></html>`;
const ORGANIZATION = `<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Organization","name":"Bikes"}</script>`;
const BREADCRUMB = `<script type="application/ld+json">
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[
{"@type":"ListItem","position":1,"name":"Home","item":"https://openseo.so/"}]}</script>`;

const SHELL = `<html><body><div id="root"></div><script src="/a.js"></script></body></html>`;

let html = page("");
let homeHtml: string | undefined;

const customer = {
  userId: "user",
  userEmail: "user@example.com",
  organizationId: "organization",
  projectId: "project",
};
const actor: ActionActor = { kind: "mcp", userId: "user", label: "Codex" };
const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

async function runLatestCheck() {
  // A completed action queues its impact capture after the check.
  const params = createWorkflow.mock.calls
    .map(([options]) => options.params)
    .filter((job) => job.kind === "schemaCheck")
    .at(-1);
  if (!params) throw new Error("no schema check queued");
  await runSchemaCheckJob(params, step);
}

async function checkHomePage() {
  await SchemaMarkupService.startCheck({
    customer,
    mode: "page",
    url: "https://openseo.so/",
  });
  await runLatestCheck();
}

async function recommendationId(schemaType: string) {
  const { recommendations } = await SchemaMarkupService.getOverview(customer);
  const found = recommendations.find((rec) => rec.schemaType === schemaType);
  if (!found) throw new Error(`no ${schemaType} recommendation`);
  return found.id;
}

const stages = async () =>
  Object.fromEntries(
    (await SchemaMarkupService.getOverview(customer)).recommendations.map(
      (rec) => [rec.schemaType, rec.stage],
    ),
  );

beforeEach(async () => {
  await testDb.seedProject();
  html = page("");
  homeHtml = undefined;
  mocks.holdCredits.mockImplementation(
    async ({ featureId, estimatedCredits }) => ({
      hold: { lockId: featureId, featureId, estimatedCredits, callIndexes: [] },
      allowed: true,
      balance: null,
    }),
  );
  mocks.finalizeHold.mockResolvedValue({ landed: true });
  mocks.renderPage.mockImplementation(async (_url, { usage }) => {
    usage.cloudflareAttempts += 1;
    return { html: page(ORGANIZATION) };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({ Status: 0, Answer: [] });
      if (url.pathname === "/robots.txt" || url.pathname.endsWith(".xml"))
        return new Response("", { status: 404 });
      const body = url.pathname === "/" ? (homeHtml ?? html) : html;
      return new Response(body, { headers: { "content-type": "text/html" } });
    }),
  );
});

it("a re-check resolves deployed markup it finds and returns missing markup to deploy", async () => {
  await SchemaMarkupService.startCheck({
    customer,
    mode: "page",
    url: "https://openseo.so/",
  });
  await runLatestCheck();
  expect(await stages()).toEqual({
    Organization: "generate",
    WebSite: "generate",
  });

  const { recommendations } = await SchemaMarkupService.getOverview(customer);
  for (const rec of recommendations) {
    await SchemaMarkupService.generateMarkup({
      projectId: "project",
      recommendationId: rec.id,
    });
  }
  expect(await stages()).toEqual({ Organization: "deploy", WebSite: "deploy" });

  for (const rec of recommendations) {
    await SchemaMarkupService.markDeployed({
      customer,
      recommendationId: rec.id,
      actor,
    });
  }
  expect(await stages()).toEqual({
    Organization: "recheck",
    WebSite: "recheck",
  });

  html = page(ORGANIZATION);
  await runLatestCheck();
  expect(await stages()).toEqual({
    Organization: "resolved",
    WebSite: "deploy",
  });
});

it("a page re-check of a deep page resolves site-wide markup found on the home page", async () => {
  await SchemaMarkupService.startCheck({
    customer,
    mode: "page",
    url: "https://openseo.so/blog/post",
  });
  await runLatestCheck();

  const organizationId = await recommendationId("Organization");
  await SchemaMarkupService.generateMarkup({
    projectId: "project",
    recommendationId: organizationId,
  });
  await SchemaMarkupService.markDeployed({
    customer,
    recommendationId: organizationId,
    actor,
  });

  homeHtml = page(ORGANIZATION);
  await SchemaMarkupService.startCheck({
    customer,
    mode: "page",
    url: "https://openseo.so/blog/post",
  });
  await runLatestCheck();
  expect((await stages()).Organization).toBe("resolved");
});

it("keeps a page recommendation whose URL now redirects to another page with the markup", async () => {
  const check = async () => {
    await SchemaMarkupService.startCheck({
      customer,
      mode: "page",
      url: "https://openseo.so/old",
    });
    await runLatestCheck();
  };
  await check();

  const fetchPage = fetch;
  vi.stubGlobal("fetch", async (input: string) =>
    input === "https://openseo.so/old"
      ? Response.redirect("https://openseo.so/new", 301)
      : fetchPage(input),
  );
  html = page(BREADCRUMB);
  await check();
  expect((await stages()).BreadcrumbList).toBe("generate");
});

it.each([
  ["https://othersite.com/blog/post", { BreadcrumbList: "generate" }],
  [
    "https://blog.openseo.so/post",
    {
      Organization: "generate",
      WebSite: "generate",
      BreadcrumbList: "generate",
    },
  ],
])(
  "checking %s raises site-wide markup only for the project's own domain",
  async (url, expected) => {
    await SchemaMarkupService.startCheck({ customer, mode: "page", url });
    await runLatestCheck();
    expect(await stages()).toEqual(expected);
  },
);

it("reads a JavaScript-shell page's JSON-LD after rendering it and settles the render hold", async () => {
  html = SHELL;
  await SchemaMarkupService.startCheck({
    customer,
    mode: "page",
    url: "https://openseo.so/",
  });
  await runLatestCheck();
  expect(await stages()).toEqual({ WebSite: "generate" });
  expect(mocks.finalizeHold).toHaveBeenCalledOnce();
});

it("a site without a sitemap is checked through the links on its root page", async () => {
  homeHtml = page('<a href="/a">A</a><a href="/b">B</a>');
  await SchemaMarkupService.startCheck({
    customer,
    mode: "site",
    url: "https://openseo.so/",
  });
  await runLatestCheck();

  const { latestCheck, usage } =
    await SchemaMarkupService.getOverview(customer);
  expect(latestCheck?.pages.map((p) => [p.url, p.status])).toEqual([
    ["https://openseo.so/", "no_schema"],
    ["https://openseo.so/a", "no_schema"],
    ["https://openseo.so/b", "no_schema"],
  ]);
  expect(usage.used).toBe(3);
});

it("fails a check whose workflow stopped and gives its page allowance back", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await SchemaMarkupService.startCheck({
      customer,
      mode: "site",
      url: "https://openseo.so/",
    });
    const fresh = await SchemaMarkupService.getOverview(customer);
    expect(fresh.latestCheck?.status).toBe("queued");
    expect(fresh.usage.used).toBe(1);

    vi.advanceTimersByTime(2 * 60_000);
    const { latestCheck, usage } =
      await SchemaMarkupService.getOverview(customer);
    expect(latestCheck?.status).toBe("failed");
    expect(latestCheck?.pages.map((p) => p.status)).toEqual(["unreachable"]);
    expect(usage.used).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("a dismissed recommendation whose markup now passes is resolved, so a later failure raises a new one", async () => {
  const organizations = async () =>
    (await SchemaMarkupService.getOverview(customer)).recommendations
      .filter((rec) => rec.schemaType === "Organization")
      .map((rec) => rec.stage);

  await checkHomePage();
  await SchemaMarkupService.dismiss({
    projectId: "project",
    recommendationId: await recommendationId("Organization"),
    actor,
  });

  await checkHomePage();
  expect(await organizations()).toEqual([]);

  html = page(ORGANIZATION);
  await checkHomePage();
  expect(await organizations()).toEqual(["resolved"]);

  html = page("");
  await checkHomePage();
  expect(sort(await organizations(), (a, b) => a.localeCompare(b))).toEqual([
    "generate",
    "resolved",
  ]);
});

it("a dismissed recommendation behind more than 200 newer ones is not raised again", async () => {
  await checkHomePage();
  await SchemaMarkupService.dismiss({
    projectId: "project",
    recommendationId: await recommendationId("Organization"),
    actor,
  });
  await testDb.client.execute(`WITH RECURSIVE pages(n) AS
    (SELECT 1 UNION ALL SELECT n + 1 FROM pages WHERE n < 201)
    INSERT INTO schema_recommendations (id, project_id, domain, schema_type,
      scope, page_url, stage, priority, reason_key, source_check_id, created_at, updated_at)
    SELECT 'newer-' || n, 'project', 'openseo.so', 'BreadcrumbList',
      'page', 'https://openseo.so/' || n, 'dismissed', 2, 'missing_breadcrumb',
      (SELECT id FROM schema_checks), '2999-01-01', '2999-01-01' FROM pages`);

  await checkHomePage();
  expect(await stages()).toEqual({ WebSite: "generate" });
});

it.each(["dismissed", "done"] as const)(
  "a recommendation closed as %s at the source closes its action in the acting person's name",
  async (toStatus) => {
    await checkHomePage();
    await syncActions("project", SYSTEM_ACTOR);

    const organization = {
      projectId: "project",
      recommendationId: await recommendationId("Organization"),
    };
    if (toStatus === "dismissed") {
      await SchemaMarkupService.dismiss({ ...organization, actor });
    } else {
      await SchemaMarkupService.generateMarkup(organization);
      await SchemaMarkupService.markDeployed({
        ...organization,
        customer,
        actor,
      });
    }

    const moves = await testDb.db
      .select()
      .from(growthActionEvents)
      .where(isNotNull(growthActionEvents.fromStatus));
    expect(moves).toMatchObject([
      { toStatus, actorKind: "mcp", actorUserId: "user", actorLabel: "Codex" },
    ]);
  },
);
