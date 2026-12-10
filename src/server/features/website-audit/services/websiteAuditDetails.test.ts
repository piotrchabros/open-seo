import { beforeEach, describe, expect, it, vi } from "vitest";
import { getJsonFromR2 } from "@/server/lib/r2";
import { getDigestDetails } from "./websiteAuditDetails";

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
// R2 lists no pictures and there is no Images binding, so none are made.
vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1", R2: { list: async () => ({ objects: [] }) } },
}));
vi.mock("@/db", () => ({ db }));
vi.mock("@/server/lib/r2", () => ({ getJsonFromR2: vi.fn() }));

const HOME = "https://example.com/";
const HERO = "https://example.com/hero.jpg";

const metric = (numericValue: number) => ({
  score: null,
  displayValue: null,
  numericValue,
});
const issue = (auditKey: string, items: object[]) => ({
  category: "performance",
  auditKey,
  title: auditKey,
  description: "",
  score: 0,
  scoreDisplayMode: "binary",
  displayValue: null,
  impactMs: null,
  impactBytes: null,
  severity: "critical",
  items: items.map((item) => JSON.stringify(item)),
});
const contrastItem = {
  node: {
    nodeLabel: "Buy now",
    selector: ".cta",
    explanation:
      "Element has insufficient color contrast of 3.57 (foreground color: #999999). Expected contrast ratio of 4.5:1",
  },
};

function payload(
  strategy: "mobile" | "desktop",
  timings: { fcp: number; lcp: number; tbt: number; cls: number; si: number },
  issues: ReturnType<typeof issue>[],
) {
  return JSON.stringify({
    version: 2,
    source: "dataforseo-lighthouse",
    hasIssueDetails: true,
    metadata: {
      requestedUrl: HOME,
      finalUrl: HOME,
      strategy,
      fetchedAt: "2026-12-01T00:00:00.000Z",
      lighthouseVersion: null,
      taskId: null,
      cost: null,
    },
    scores: {
      performance: 50,
      accessibility: 80,
      "best-practices": 90,
      seo: 90,
    },
    metrics: {
      firstContentfulPaint: metric(timings.fcp),
      largestContentfulPaint: metric(timings.lcp),
      totalBlockingTime: metric(timings.tbt),
      cumulativeLayoutShift: metric(timings.cls),
      speedIndex: metric(timings.si),
      timeToInteractive: metric(0),
      interactionToNextPaint: metric(0),
      serverResponseTime: metric(0),
    },
    issues,
  });
}

// One image under two overlapping image audits, and one contrast node that
// both strategies report.
const PAYLOADS: Record<string, string> = {
  "lh/mobile": payload(
    "mobile",
    { fcp: 2000, lcp: 3000, tbt: 300, cls: 0.05, si: 4000 },
    [
      issue("uses-optimized-images", [
        { url: HERO, totalBytes: 500_000, wastedBytes: 200_000 },
      ]),
      issue("modern-image-formats", [
        { url: HERO, totalBytes: 500_000, wastedBytes: 300_000 },
      ]),
      issue("color-contrast", [contrastItem]),
      issue("link-name", [
        { node: { snippet: '<a href="/cart"></a>', selector: "header a" } },
      ]),
    ],
  ),
  "lh/desktop": payload(
    "desktop",
    { fcp: 800, lcp: 1200, tbt: 0, cls: 0, si: 1000 },
    [
      issue("uses-optimized-images", [
        { url: HERO, totalBytes: 500_000, wastedBytes: 100_000 },
      ]),
      issue("color-contrast", [contrastItem]),
    ],
  ),
};

const input = {
  projectId: "project",
  organizationId: "organization",
  siteAuditId: "audit",
};

beforeEach(async () => {
  await testDb.seedProject();
  vi.mocked(getJsonFromR2).mockImplementation(async (key) => PAYLOADS[key]);
});

// Content pages: two poor (short; no links in the body), one good, one
// average, and one from before the signals were stored (never good).
async function seedAudit(status: string) {
  await testDb.client.executeMultiple(`
    INSERT INTO audits (id, project_id, started_by_user_id, start_url, status, config, pages_crawled, pages_total)
      VALUES ('audit', 'project', 'user', '${HOME}', '${status}', '{"maxPages":100,"lighthouseStrategy":"auto"}', 5, 5);
    INSERT INTO audit_pages (id, audit_id, url, status_code, word_count, is_indexable, images_missing_alt, question_count, content_link_count) VALUES
      ('home', 'audit', '${HOME}', 200, 900, 1, 2, 2, 3),
      ('short', 'audit', '${HOME}short', 200, 200, 1, 0, 3, 5),
      ('unlinked', 'audit', '${HOME}unlinked', 200, 800, 1, 0, 3, 0),
      ('average', 'audit', '${HOME}average', 200, 400, 1, 0, 0, 1),
      ('legacy', 'audit', '${HOME}legacy', 200, 1000, 1, 0, NULL, NULL);
    INSERT INTO audit_issues (id, audit_id, page_id, page_url, issue_type, severity, details_json) VALUES
      ('i1', 'audit', 'home', '${HOME}', 'images-missing-alt', 'info',
        '{"imagesMissingAlt":2,"imagesTotal":4,"srcs":["${HOME}a.png","${HOME}b.png"]}');
    INSERT INTO audit_lighthouse_results (id, audit_id, page_id, strategy, performance_score, r2_key) VALUES
      ('l1', 'audit', 'home', 'mobile', 50, 'lh/mobile'),
      ('l2', 'audit', 'home', 'desktop', 95, 'lh/desktop');
  `);
}

describe("getDigestDetails", () => {
  it("reads per-page lab metrics, deduplicated images and accessibility nodes from the Lighthouse payloads", async () => {
    await seedAudit("completed");

    const details = await getDigestDetails(input);

    expect(details.coreWebVitals).toMatchObject({
      pagesTested: 1,
      // CRUX_API_KEY is unset.
      fieldDataConfigured: false,
      origin: null,
      pages: [
        {
          url: HOME,
          strategy: "mobile",
          fcpMs: 2000,
          tbtMs: 300,
          speedIndexMs: 4000,
          failing: ["lcp", "fcp", "tbt", "si"],
          field: null,
        },
        { url: HOME, strategy: "desktop", failing: [] },
      ],
    });
    // The audits overlap, so the image counts once at its largest saving.
    expect(details.images).toMatchObject({
      imagesWithSavings: 1,
      totalSavingsKb: 293,
      items: [
        {
          url: HERO,
          pageUrl: HOME,
          sizeKb: 488,
          savingsKb: 293,
          check: "modern-image-formats",
        },
      ],
    });
    expect(details.images?.items[0]?.fix).toBeTypeOf("string");
    expect(details.accessibility?.contrast).toMatchObject({
      count: 1,
      items: [
        { element: "Buy now", selector: ".cta", ratio: 3.57, required: 4.5 },
      ],
    });
    expect(details.accessibility?.unnamedControls.items).toMatchObject([
      { pageUrl: HOME, kind: "link", selector: "header a" },
    ]);
  });

  it("rates every page's content and lists images without alt text from the crawl", async () => {
    await seedAudit("completed");

    const details = await getDigestDetails(input);

    expect(details.contentPages).toMatchObject({
      rated: 5,
      good: 1,
      average: 2,
      poor: 2,
    });
    expect(
      details.contentPages?.items.map((item) => [item.url, item.rating]),
    ).toEqual([
      [`${HOME}short`, "poor"],
      [`${HOME}unlinked`, "poor"],
      [`${HOME}average`, "average"],
      [`${HOME}legacy`, "average"],
      [HOME, "good"],
    ]);
    expect(details.accessibility?.imagesWithoutAlt).toMatchObject({
      count: 2,
      items: [{ src: `${HOME}a.png` }, { src: `${HOME}b.png` }],
    });
    expect(details.issueExamples).toMatchObject([
      {
        type: "images-missing-alt",
        examplePages: [{ pageUrl: HOME }],
      },
    ]);
    expect(details.issueExamples?.[0]?.examplePages[0]?.detail).toContain(
      "imagesMissingAlt: 2",
    );
  });

  it("returns only progress while the crawl runs, without reading payloads", async () => {
    await seedAudit("running");

    const details = await getDigestDetails(input);

    expect(details).toMatchObject({
      state: "running",
      coreWebVitals: null,
      images: null,
      contentPages: null,
      accessibility: null,
    });
    expect(getJsonFromR2).not.toHaveBeenCalled();
  });
});
