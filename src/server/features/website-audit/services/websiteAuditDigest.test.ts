import { beforeEach, describe, expect, it, vi } from "vitest";
import { readPageMarkdown } from "@/server/lib/scrape";
import { EXCLUDED_ARTICLE_RULES } from "./articleSample";
import { getDigest } from "./websiteAuditDigest";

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
vi.mock("@/server/lib/scrape", () => ({ readPageMarkdown: vi.fn() }));

// Long enough to pass text_length; images without alt and no links, which
// the excluded rules would otherwise mark red.
const ARTICLE = [
  "# Rowery miejskie na co dzień",
  "Rowery są dobre. Jeździmy nimi codziennie po mieście.",
  "![](a.png) ![](b.png)",
  ...Array.from(
    { length: 40 },
    () =>
      "Krótkie zdanie o rowerach. Rower jest lekki i szybki. Każdy może jeździć.",
  ),
].join("\n\n");

const input = {
  projectId: "project",
  organizationId: "organization",
  siteAuditId: "audit",
  language: "pl",
};

beforeEach(async () => {
  await testDb.seedProject();
  vi.mocked(readPageMarkdown).mockResolvedValue({
    url: "https://example.com/x",
    title: null,
    metaDescription: null,
    markdown: ARTICLE,
  });
});

async function seedAudit(status: string) {
  await testDb.client.executeMultiple(`
    INSERT INTO audits (id, project_id, started_by_user_id, start_url, status, config, pages_crawled, pages_total)
      VALUES ('audit', 'project', 'user', 'https://example.com/', '${status}', '{"maxPages":100,"lighthouseStrategy":"auto"}', 10, 10);
    INSERT INTO audit_pages (id, audit_id, url, status_code, word_count, h2_count, crawl_depth, is_indexable, has_structured_data, question_count, content_link_count) VALUES
      ('home', 'audit', 'https://example.com/', 200, 300, 0, 0, 1, 1, NULL, NULL),
      ('listing', 'audit', 'https://example.com/blog/', 200, 200, 0, 1, 1, 1, NULL, NULL),
      ('post', 'audit', 'https://example.com/blog/first-post', 200, 900, 3, 2, 1, 0, 2, 3),
      ('long', 'audit', 'https://example.com/services/guide', 200, 700, 2, 1, 1, 0, NULL, NULL),
      ('service', 'audit', 'https://example.com/uslugi/serwis', 200, 400, 1, 2, 1, 0, NULL, NULL),
      ('contact', 'audit', 'https://example.com/kontakt', 200, 400, 0, 1, 1, 0, NULL, NULL),
      ('hidden', 'audit', 'https://example.com/blog/hidden', 200, 900, 3, 2, 0, 0, NULL, NULL),
      ('moved', 'audit', 'https://example.com/old', 301, 0, 0, 1, 1, 0, NULL, NULL),
      ('gone', 'audit', 'https://example.com/gone', 404, 0, 0, 1, 1, 0, NULL, NULL),
      ('down', 'audit', 'https://example.com/down', NULL, 0, 0, 1, 1, 0, NULL, NULL);
    INSERT INTO audit_issues (id, audit_id, page_id, page_url, issue_type, severity) VALUES
      ('i1', 'audit', 'gone', 'https://example.com/gone', 'missing-title', 'critical');
    INSERT INTO audit_lighthouse_results (id, audit_id, page_id, strategy, performance_score, lcp_ms, cls) VALUES
      ('l1', 'audit', 'home', 'mobile', 40, 3000, 0.1),
      ('l2', 'audit', 'post', 'mobile', 60, 2000, 0.2),
      ('l3', 'audit', 'home', 'desktop', 90, 1000, 0);
  `);
}

describe("getDigest", () => {
  it("reports progress only while the crawl runs", async () => {
    await seedAudit("running");

    const digest = await getDigest(input);

    expect(digest).toMatchObject({
      state: "running",
      crawl: null,
      content: null,
    });
    expect(digest.progress).toContain("10/10 pages");
    expect(readPageMarkdown).not.toHaveBeenCalled();
  });

  it("refuses an audit from another project", async () => {
    await seedAudit("completed");
    await testDb.client.execute(
      "INSERT INTO projects (id, organization_id, name, domain) VALUES ('other', 'organization', 'Other', 'other.com')",
    );

    await expect(
      getDigest({ ...input, projectId: "other" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("digests a finished audit and checks its service and article pages against a focus keyphrase", async () => {
    await seedAudit("completed");

    const digest = await getDigest({
      ...input,
      record: {
        websiteAuditId: "website-audit",
        security: null,
        errors: [],
        // www. and a trailing slash still match the crawled post URL.
        rankedKeywords: [
          {
            keyword: "rowery miejskie",
            position: 4,
            searchVolume: 900,
            url: "https://www.example.com/blog/first-post/",
            etv: 50,
          },
        ],
      },
    });

    expect(digest.state).toBe("ready");
    expect(digest.crawl).toMatchObject({
      byStatus: {
        ok: 7,
        redirect: 1,
        clientError: 1,
        serverError: 0,
        unreachable: 1,
      },
      structuredData: { pages: 2, of: 7 },
    });
    expect(digest.issues).toMatchObject([
      { type: "missing-title", severity: "critical", count: 1 },
    ]);
    expect(digest.performance).toMatchObject({
      pagesTested: 2,
      mobile: { performanceMedian: 50, lcpMsMedian: 2500, clsMedian: 0.15 },
      desktop: { performanceMedian: 90 },
    });

    // The listing page, the home page and the noindex post are not articles.
    const content = digest.content;
    expect(content?.articlesDetected).toBe(2);
    expect(content?.sections).toEqual(
      expect.arrayContaining([
        { pathPrefix: "/blog/", pages: 1 },
        { pathPrefix: "/services/", pages: 1 },
      ]),
    );
    // Neither the contact page nor the blog listing is checked; the post
    // with organic traffic comes first.
    const checked = content?.checked ?? [];
    expect(checked.map((page) => [page.url, page.kind])).toEqual([
      ["https://example.com/blog/first-post", "article"],
      ["https://example.com/", "service"],
      ["https://example.com/services/guide", "article"],
      ["https://example.com/uslugi/serwis", "service"],
    ]);
    expect(checked[0].keyphrase).toMatchObject({
      text: "rowery miejskie",
      source: "ranking",
      position: 4,
    });
    expect(checked[0].keyphrase?.inIntroduction).not.toBe("na");
    // Without a ranking keyword the keyphrase comes from the page's H1.
    expect(checked[3].keyphrase).toMatchObject({
      text: "Rowery miejskie na co dzień",
      source: "h1",
      inH1: null,
    });
    for (const page of checked) {
      const failing = page.failing.map((rule) => rule.id);
      expect(
        failing.filter((id) => EXCLUDED_ARTICLE_RULES.includes(id)),
      ).toEqual([]);
    }
    // Only the post has the words, question headings and body links of a good page.
    expect(content?.rating).toEqual({ rated: 6, good: 1, average: 4, poor: 1 });
    // The seeded pages predate the FAQ signals: not checked, not zero.
    expect(content?.structure.faqSections).toBeNull();
  });
});
