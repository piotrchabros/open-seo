import { beforeEach, expect, it, vi } from "vitest";
import { growthAnalyses } from "@/db/schema";
import { getGrowthAnalysisTool } from "./growth-analysis-tools";
import { makeToolContext } from "./tool-test-support";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
  usesBetterAuthServer: async () => false,
}));
vi.mock("ai", () => ({
  generateText: vi.fn(),
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: vi.fn(),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(growthAnalyses).values(
    [1, 2, 3].map((n) => ({
      id: `a${n}`,
      projectId: "project",
      trigger: "manual" as const,
      status: "completed" as const,
      createdAt: `2026-01-0${n}T00:00:00.000Z`,
      estimatedCostUsd: 0,
      capUsd: 0,
    })),
  );
});

it("pages the history with a cursor", async () => {
  const read = (limit: number, cursor?: string) =>
    getGrowthAnalysisTool.handler(
      { projectId: "project", limit, cursor },
      makeToolContext({ organizationId: "organization" }),
    );

  const first = await read(2);
  expect(first.structuredContent).toMatchObject({
    history: [{ id: "a3" }, { id: "a2" }],
    historyTotal: 3,
    nextCursor: "2",
  });

  const last = await read(2, "2");
  expect(last.structuredContent).toMatchObject({
    history: [{ id: "a1" }],
    historyTotal: 3,
    nextCursor: null,
  });
});
