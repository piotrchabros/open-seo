import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type * as RuntimeEnv from "@/server/lib/runtime-env";
import { KnowledgeService } from "./KnowledgeService";

const { testDb, createWorkflow } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    createWorkflow: vi.fn<(options: { id: string; params: object }) => void>(),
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

it("topic excerpts put the project's matching live documents before the shared base, capped per excerpt", async () => {
  const addDoc = async (
    catalogId: string,
    name: string,
    text: string,
    projectId = scope.projectId,
  ) =>
    (
      await KnowledgeService.addText({
        customer: { ...customer, projectId },
        catalogId,
        name,
        text,
      })
    ).documentId;

  const { catalogId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Pricing",
    base: "project",
  });
  await addDoc(catalogId, "topic", "t".repeat(5_000));
  const trashedId = await addDoc(catalogId, "trashed", "x");
  await KnowledgeService.deleteItems({
    ...scope,
    catalogIds: [],
    documentIds: [trashedId],
  });

  const other = await KnowledgeService.createCatalog({
    ...scope,
    projectId: "project-2",
    name: "Pricing",
    base: "project",
  });
  await addDoc(other.catalogId, "other project", "o", "project-2");

  const shared = await KnowledgeService.createCatalog({
    ...scope,
    name: "Shared",
    base: "shared",
  });
  await addDoc(shared.catalogId, "shared", "s".repeat(5_000));

  expect(
    await KnowledgeService.getTopicExcerpts({ ...scope, topic: "pricing" }),
  ).toEqual([
    { name: "topic", text: "t".repeat(2_000) },
    { name: "shared", text: "s".repeat(2_000) },
  ]);
});

it("a URL document keeps the page's paragraph breaks", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) =>
      String(input).includes("dns-query")
        ? Response.json({
            Status: 0,
            Answer: [{ type: 1, data: "93.184.216.34" }],
          })
        : new Response(
            "<body><p>First paragraph.</p><p>Second one.</p></body>",
          ),
    ),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { catalogId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Pages",
    base: "project",
  });

  const { documentId } = await KnowledgeService.addUrl({
    customer,
    catalogId,
    url: "https://example.com/page",
  });

  const result = await testDb.client.execute({
    sql: "SELECT content FROM knowledge_document_texts WHERE document_id = ?",
    args: [documentId],
  });
  expect(result.rows[0].content).toBe("First paragraph.\nSecond one.");
});

it("retrying a failed document restarts its tagging even when it was added long ago", async () => {
  const { catalogId } = await KnowledgeService.createCatalog({
    ...scope,
    name: "Docs",
    base: "project",
  });
  const { documentId } = await KnowledgeService.addText({
    customer,
    catalogId,
    name: "Doc",
    text: "x",
  });
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  await testDb.client.execute({
    sql: "UPDATE knowledge_documents SET status = 'failed', created_at = ?, updated_at = ? WHERE id = ?",
    args: [hourAgo, hourAgo, documentId],
  });

  await KnowledgeService.retryTagging({ customer, documentId });

  const { documents } = await KnowledgeService.list({ ...scope, base: "all" });
  expect(documents.find((d) => d.id === documentId)?.status).toBe("processing");
  const [{ id, params }] = createWorkflow.mock.lastCall!;
  expect(id).not.toBe(documentId);
  expect(params).toMatchObject({ documentId });
});
