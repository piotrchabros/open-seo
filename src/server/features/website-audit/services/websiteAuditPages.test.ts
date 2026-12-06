import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPagesPart } from "./websiteAuditPages";

const { testDb, db } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  const { drizzle } = await import("drizzle-orm/libsql");
  const auditSchema = await import("@/db/audit.schema");
  const sqlite = await createTestDb();
  // The audit schema too, for the audit repository's relational `db.query` reads.
  return {
    testDb: sqlite,
    db: drizzle(sqlite.client, { schema: auditSchema }),
  };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db }));

const input = {
  projectId: "project",
  organizationId: "organization",
  siteAuditId: "audit",
};

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.client.executeMultiple(`
    INSERT INTO audits (id, project_id, started_by_user_id, start_url, status, config, pages_crawled, pages_total)
      VALUES ('audit', 'project', 'user', 'https://example.com/', 'completed', '{"maxPages":100,"lighthouseStrategy":"auto"}', 4, 4);
    INSERT INTO audit_pages (id, audit_id, url, status_code, word_count, h1_count, h1_text, h2_count, h3_count, crawl_depth, is_indexable, question_count, has_faq_section, has_faq_schema) VALUES
      ('old', 'audit', 'https://example.com/old', 200, 400, 1, NULL, 2, 0, 0, 1, NULL, NULL, NULL),
      ('faq', 'audit', 'https://example.com/faq', 200, 400, 1, 'Pytania', 2, 1, 1, 1, 3, 1, 0),
      ('skip', 'audit', 'https://example.com/skip', 200, 400, 1, 'Skip', 2, 0, 1, 1, 0, 0, 0),
      ('no-h1', 'audit', 'https://example.com/no-h1', 200, 400, 0, NULL, 2, 0, 2, 1, 0, 0, 0);
    INSERT INTO audit_issues (id, audit_id, page_id, page_url, issue_type, severity) VALUES
      ('i1', 'audit', 'skip', 'https://example.com/skip', 'heading-order-skip', 'warning');
  `);
});

describe("getPagesPart", () => {
  it("lists every page's structure with problems first and pages through the rows", async () => {
    const pages = await getPagesPart({ ...input, offset: 0 });

    expect(pages).toMatchObject({ state: "ready", total: 4, nextOffset: null });
    expect(
      pages.items.map(({ url, headingSkip, problems }) => ({
        url,
        headingSkip,
        problems,
      })),
    ).toEqual([
      {
        url: "https://example.com/faq",
        headingSkip: false,
        problems: ["faq_without_schema"],
      },
      {
        url: "https://example.com/skip",
        headingSkip: true,
        problems: ["heading_skip"],
      },
      {
        url: "https://example.com/no-h1",
        headingSkip: false,
        problems: ["no_h1"],
      },
      { url: "https://example.com/old", headingSkip: false, problems: [] },
    ]);
    // A page crawled before the FAQ signals were stored reads as not checked.
    expect(pages.items[3]).toMatchObject({
      faqSection: null,
      faqSchema: null,
      questions: null,
    });

    const rest = await getPagesPart({ ...input, offset: 3 });
    expect(rest.items.map((row) => row.url)).toEqual([
      "https://example.com/old",
    ]);
  });
});
