import { beforeEach, describe, expect, it, vi } from "vitest";
import { listKnowledgeTool } from "./knowledge-tools";
import { makeToolContext, textContent } from "./tool-test-support";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  list: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({ env: {}, waitUntil: vi.fn() }));
vi.mock("@/server/features/projects/services/ProjectService", () => ({
  ProjectService: { getProjectForOrganization: mocks.authorize },
}));
vi.mock("@/server/features/knowledge/services/KnowledgeService", () => ({
  KnowledgeService: { list: mocks.list },
}));

const projectId = "00000000-0000-4000-8000-000000000001";
const catalog = (id: string) => ({
  id,
  name: id,
  base: "project",
  documentCount: 0,
  coverage: [],
});

beforeEach(() => {
  mocks.authorize.mockResolvedValue({ id: projectId, domain: "example.com" });
  mocks.list.mockResolvedValue({
    catalogs: [catalog("cat_live")],
    trashedCatalogs: [catalog("cat_trashed")],
    documents: [],
    usage: { chars: 0, limit: null },
  });
});

describe("list_knowledge", () => {
  it('lists trashed catalogs, not live ones, for base "trash"', async () => {
    const result = await listKnowledgeTool.handler(
      { projectId, base: "trash" },
      makeToolContext(),
    );
    const text = textContent(result);
    expect(text).toContain("cat_trashed");
    expect(text).not.toContain("cat_live");
    expect(result.structuredContent?.catalogs).toEqual([
      expect.objectContaining({ id: "cat_trashed" }),
    ]);
  });
});
