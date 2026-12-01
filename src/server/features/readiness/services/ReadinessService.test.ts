import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { getAllowanceUsage } from "@/server/billing/allowances";
import type { GrowthJobParams } from "@/server/workflows/growthJobs";
import { ReadinessService } from "./ReadinessService";
import { runReadinessAuditJob } from "./readinessAuditJob";

const { testDb, createWorkflow } = await vi.hoisted(async () => {
  const { createAiVisibilityTestDb } =
    await import("@/server/features/ai-visibility/aiVisibilityTestDb");
  return {
    testDb: await createAiVisibilityTestDb(),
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
}));

const PAGE = `<html lang="en"><head><title>Guide</title>
<meta name="author" content="Jane Doe"></head><body><h1>Guide</h1>
<p>We write plain sentences about bikes. Bikes are fun to ride.</p>
<ul><li>Fast</li><li>Light</li></ul>
<a href="https://a.example.org/x">A</a><a href="https://b.example.org/y">B</a>
</body></html>`;

beforeEach(async () => {
  await testDb.seedProject();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({ Status: 0, Answer: [] });
      if (url.hostname === "down.test") throw new Error("connect failed");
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
