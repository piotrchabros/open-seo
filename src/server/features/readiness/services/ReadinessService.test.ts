import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { getAllowanceUsage } from "@/server/billing/allowances";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { ReadinessService } from "./ReadinessService";
import { runReadinessAuditJob } from "./readinessAuditJob";
import { JS_SHELL_ERROR } from "@/server/lib/readiness/renderShell";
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
        (options: { id: string; params: GrowthJobParams }) => Promise<void>
      >(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: createWorkflow },
    BROWSER: {},
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
// Hosted billing so allowance claims are counted; no env values, so fetches go direct.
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
vi.mock("@/server/lib/posthog", () => ({ captureServerEvent: vi.fn() }));
vi.mock("@/server/email/onboarding-drip", () => ({
  sendCreditsExhaustedEvent: vi.fn(),
}));

const PAGE = `<html lang="en"><head><title>Guide</title>
<meta name="author" content="Jane Doe"></head><body><h1>Guide</h1>
<p>We write plain sentences about bikes. Bikes are fun to ride.</p>
<ul><li>Fast</li><li>Light</li></ul>
<a href="https://a.example.org/x">A</a><a href="https://b.example.org/y">B</a>
</body></html>`;

const SHELL = `<html><body><div id="root"></div><script src="/a.js"></script></body></html>`;

beforeEach(async () => {
  await testDb.seedProject();
  mocks.holdCredits.mockImplementation(
    async ({ featureId, estimatedCredits }) => ({
      hold: { lockId: featureId, featureId, estimatedCredits, callIndexes: [] },
      allowed: true,
      balance: null,
    }),
  );
  mocks.finalizeHold.mockResolvedValue({ landed: true });
  mocks.renderPage.mockImplementation(async (url, { usage }) => {
    if (new URL(url).hostname === "broken.test") throw new Error("no render");
    usage.cloudflareAttempts += 1;
    return { html: PAGE };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({ Status: 0, Answer: [] });
      if (url.hostname === "down.test") throw new Error("connect failed");
      if (url.hostname === "spa.test" || url.hostname === "broken.test")
        return new Response(SHELL, {
          headers: { "content-type": "text/html" },
        });
      if (url.pathname === "/robots.txt")
        return new Response("", { status: 404 });
      return new Response(PAGE, { headers: { "content-type": "text/html" } });
    }),
  );
});

it("an unreachable URL gives its allowance unit back and a not-applicable check is left out of the score", async () => {
  const customer = {
    userId: "user",
    userEmail: "user@example.com",
    organizationId: "organization",
    projectId: "project",
  };
  const { auditId } = await ReadinessService.startAudit({
    customer,
    urls: ["https://ok.test/", "https://down.test/"],
  });
  expect((await getAllowanceUsage("organization", "readiness_url")).used).toBe(
    2,
  );

  const [[{ params }]] = createWorkflow.mock.calls;
  const step = {
    do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
  } as unknown as WorkflowStep;
  await runReadinessAuditJob(params, step);

  expect((await getAllowanceUsage("organization", "readiness_url")).used).toBe(
    1,
  );
  const detail = await ReadinessService.getAudit("project", auditId);
  const bad = detail?.results.find((r) => r.url.includes("down.test"));
  const good = detail?.results.find((r) => r.url.includes("ok.test"));
  expect(bad).toMatchObject({ status: "unreachable", score: null });
  expect(bad?.error).toBeTruthy();
  expect(good?.checks.howto).toBe("na");
  const applicable = Object.values(good?.checks ?? {}).filter(
    (outcome) => outcome !== "na",
  ).length;
  expect(good?.applicable).toBe(applicable);
  expect(good?.score).toBe((good?.passed ?? 0) / applicable);
});

it("renders a JavaScript shell before checking it; a shell that fails to render stays unchecked and its hold is released", async () => {
  const customer = {
    userId: "user",
    userEmail: "user@example.com",
    organizationId: "organization",
    projectId: "project",
  };
  const { auditId } = await ReadinessService.startAudit({
    customer,
    urls: ["https://spa.test/", "https://broken.test/"],
  });
  const [[{ params }]] = createWorkflow.mock.calls;
  const step = {
    do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
  } as unknown as WorkflowStep;
  await runReadinessAuditJob(params, step);

  const detail = await ReadinessService.getAudit("project", auditId);
  expect(detail?.results.find((r) => r.url.includes("spa.test"))?.status).toBe(
    "checked",
  );
  expect(
    detail?.results.find((r) => r.url.includes("broken.test")),
  ).toMatchObject({ status: "unreachable", error: JS_SHELL_ERROR });
  expect((await getAllowanceUsage("organization", "readiness_url")).used).toBe(
    1,
  );
  const charges = mocks.finalizeHold.mock.calls.map(([, credits]) => credits);
  expect(charges).toHaveLength(2);
  expect(charges.filter((credits) => credits > 0)).toHaveLength(1);
  expect(charges).toContain(0);
});
