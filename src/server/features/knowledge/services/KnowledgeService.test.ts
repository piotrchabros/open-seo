import { beforeEach, expect, it, vi } from "vitest";
import type * as RuntimeEnv from "@/server/lib/runtime-env";
import { KnowledgeService } from "./KnowledgeService";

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
// Hosted billing so the character limit applies (600,000 on no plan).
vi.mock("@/server/lib/runtime-env", async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeEnv>()),
  isHostedServerAuthMode: async () => true,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/billing/subscription", () => ({
  getPaidPlanId: async () => null,
}));

const scope = { organizationId: "organization", projectId: "project" };
const customer = { ...scope, userId: "user", userEmail: "user@example.com" };

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.client.executeMultiple(`
    INSERT INTO projects (id, organization_id, name, domain)
      VALUES ('project-2', 'organization', 'Second', 'second.test');
    INSERT INTO organization (id, name, slug, created_at)
      VALUES ('other-org', 'Other', 'other-org', 0);
    INSERT INTO projects (id, organization_id, name, domain)
      VALUES ('other-project', 'other-org', 'Other', 'other.test');
  `);
});

it("a shared catalog is visible to its own organization only, and a name clash on moving into the shared base is a CONFLICT", async () => {
  const { catalogId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Pricing",
    base: "project",
  });
  await KnowledgeService.moveCatalog({
    ...scope,
    catalogId,
    targetBase: "shared",
  });

  const names = async (s: typeof scope) =>
    (await KnowledgeService.list({ ...s, base: "all" })).catalogs.map(
      (c) => c.name,
    );
  expect(await names({ ...scope, projectId: "project-2" })).toEqual([
    "Pricing",
  ]);
  expect(
    await names({ organizationId: "other-org", projectId: "other-project" }),
  ).toEqual([]);

  // The same name is free in the project base, so only the shared one can clash.
  const { catalogId: duplicateId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Pricing",
    base: "project",
  });
  await expect(
    KnowledgeService.moveCatalog({
      ...scope,
      catalogId: duplicateId,
      targetBase: "shared",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});

it("concurrent uploads over the character limit admit exactly one, and trashing frees its characters", async () => {
  await testDb.client.execute(
    "INSERT INTO knowledge_usage (organization_id, chars, updated_at) VALUES ('organization', 550000, '')",
  );
  const { catalogId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Docs",
    base: "project",
  });
  const add = () =>
    KnowledgeService.addText({
      customer,
      catalogId,
      name: "Doc",
      text: "x".repeat(40_000),
    });

  const results = await Promise.allSettled([add(), add()]);
  const admitted = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  expect(admitted).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0].reason).toMatchObject({ code: "ALLOWANCE_EXHAUSTED" });

  await KnowledgeService.deleteItems({
    ...scope,
    catalogIds: [],
    documentIds: [admitted[0].value.documentId],
  });
  await expect(add()).resolves.toHaveProperty("documentId");
});
