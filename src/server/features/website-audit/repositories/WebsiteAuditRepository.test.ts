import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sort } from "remeda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebsiteAuditRepository } from "./WebsiteAuditRepository";
import { recordToStartData } from "./websiteAuditRecord";

// Real SQL over every SQLite migration: project scoping and the child-row
// ordering are query behavior a mocked builder chain cannot see.
const state = vi.hoisted(() => ({ database: null as DatabaseSync | null }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/db", async () => {
  const db = drizzle(async (query, params, method) => {
    if (!state.database) throw new Error("Database not initialized");
    const statement = state.database.prepare(query);
    const values = params.map((value: unknown): SQLInputValue => {
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "bigint"
      )
        return value;
      throw new Error("Unexpected SQL parameter");
    });
    if (method === "run") {
      statement.run(...values);
      return { rows: [] };
    }
    const rows = statement.all(...values).map((row) => Object.values(row));
    return { rows: method === "get" ? (rows[0] ?? []) : rows };
  });
  return { db };
});
vi.mock("@/db/runBatch", async () => {
  const { db } = await import("@/db");
  return {
    runBatch: async (build: (tx: typeof db) => Promise<unknown>[]) => {
      for (const statement of build(db)) await statement;
    },
  };
});

const audit = {
  id: "wa-1",
  projectId: "p-1",
  url: "https://example.com",
  host: "example.com",
  locationCode: 2840,
  languageCode: "en",
  maxPages: 50,
  siteAuditId: "site-1",
  estimatedCostUsd: 1,
  capUsd: 2,
};

const startData = {
  readinessAuditId: null,
  visibility: {
    overview: {
      organicTraffic: 120,
      organicKeywords: 40,
      top3: 2,
      top10: 8,
      top50: 30,
    },
    aiOverview: null,
    backlinks: {
      backlinks: 900,
      referringDomains: 40,
      rank: 30,
      referringPages: 300,
      brokenBacklinks: 4,
      spamScore: 12,
      year: {
        referringDomainsYearAgo: 30,
        newReferringDomains: 15,
        lostReferringDomains: 5,
      },
      topReferringDomains: [
        {
          domain: "news.com",
          backlinks: 3,
          rank: 60,
          spamScore: 1,
          firstSeen: "2025-01-02",
        },
        {
          domain: "blog.com",
          backlinks: 1,
          rank: 20,
          spamScore: null,
          firstSeen: null,
        },
      ],
      anchorSample: {
        domains: 40,
        dofollowDomains: 30,
        anchors: [
          { anchor: "example", domains: 20, dofollowDomains: 18 },
          { anchor: "", domains: 5, dofollowDomains: 1 },
        ],
      },
    },
    rankedKeywords: [
      { keyword: "b", position: 2, searchVolume: 10, url: "/b", etv: 1 },
      { keyword: "a", position: 1, searchVolume: 20, url: "/a", etv: 2 },
    ],
    competitors: [
      {
        domain: "rival.com",
        avgPosition: 4,
        sharedKeywords: 9,
        organicKeywords: 90,
        backlinks: { backlinks: 2000, referringDomains: 120, rank: 45 },
        top3: 1,
        top10: 5,
        top50: 20,
      },
      {
        domain: "other.com",
        avgPosition: 7,
        sharedKeywords: 3,
        organicKeywords: 50,
        backlinks: null,
        top3: null,
        top10: null,
        top50: null,
      },
    ],
    opportunities: [
      {
        seed: "seo",
        ideas: [
          { keyword: "seo tools", searchVolume: 5, difficulty: 30 },
          { keyword: "seo tips", searchVolume: 3, difficulty: 20 },
        ],
      },
    ],
  },
  security: {
    host: "example.com",
    https: { served: true, httpRedirectsToHttps: true },
    certificate: { notAfter: "2999-01-01T00:00:00.000Z", daysLeft: 1 },
    certificateError: null,
    wordpress: {
      versionOnSite: "6.0",
      versionExposed: true,
      latestVersion: "6.5",
      plugins: [
        {
          slug: "akismet",
          version: "1",
          latestVersion: "2",
          status: "outdated" as const,
        },
      ],
      outdatedPlugins: 1,
      closedPlugins: 0,
      xmlrpcEnabled: false,
      debugLogExposed: false,
    },
  },
  rankedMore: [
    { keyword: "c", position: 30, searchVolume: 5, url: "/c", etv: null },
  ],
  errors: [{ section: "backlinks", message: "boom" }],
};

beforeEach(async () => {
  state.database?.close();
  state.database = new DatabaseSync(":memory:");
  const migrations = sort(
    readdirSync("drizzle/sqlite").filter((name) => name.endsWith(".sql")),
    (a, b) => a.localeCompare(b),
  );
  for (const file of migrations) {
    state.database.exec(readFileSync(`drizzle/sqlite/${file}`, "utf8"));
  }
  state.database.exec(`
    INSERT INTO organization (id, name, slug, created_at) VALUES ('org', 'Org', 'org', 0);
    INSERT INTO projects (id, organization_id, name) VALUES
      ('p-1', 'org', 'One'), ('p-2', 'org', 'Two');
    INSERT INTO audits (id, project_id, started_by_user_id, start_url) VALUES
      ('site-1', 'p-1', 'u', 'https://example.com');
    INSERT INTO reports (id, project_id, title, summary, html, created_by, created_by_user_id, size_bytes) VALUES
      ('r-1', 'p-1', 'R', '', '', 'user', 'u', 0),
      ('r-2', 'p-2', 'R', '', '', 'user', 'u', 0);
  `);
  await WebsiteAuditRepository.create(audit);
});

describe("WebsiteAuditRepository", () => {
  it("returns saved start data in rank order and rebuilds it", async () => {
    await WebsiteAuditRepository.saveStartData("wa-1", startData);

    const record = await WebsiteAuditRepository.get("p-1", "wa-1");
    expect(record?.keywords.map((k) => k.keyword)).toEqual([
      "seo tools",
      "seo tips",
      "b",
      "a",
      "c",
    ]);
    expect(record?.plugins.map((p) => p.slug)).toEqual(["akismet"]);
    expect(record?.errors).toEqual(startData.errors);

    const rebuilt = recordToStartData(record!, Date.parse("2998-12-30"));
    expect(rebuilt.visibility).toEqual(startData.visibility);
    expect(rebuilt.errors).toEqual(startData.errors);
    expect(rebuilt.security?.certificate?.daysLeft).toBe(2);
    expect(rebuilt.security?.wordpress?.outdatedPlugins).toBe(1);
  });

  it("does not return another project's audit", async () => {
    expect(await WebsiteAuditRepository.get("p-2", "wa-1")).toBeNull();
    expect(
      await WebsiteAuditRepository.getBySiteAudit("p-2", "site-1"),
    ).toBeNull();
    expect(await WebsiteAuditRepository.getLatest("p-2")).toBeNull();
    expect(await WebsiteAuditRepository.listLinks("p-2")).toEqual([]);
    expect(await WebsiteAuditRepository.listLinks("p-1")).toEqual([
      { siteAuditId: "site-1", websiteAuditId: "wa-1" },
    ]);
  });

  it("links a report only inside the audit's project", async () => {
    expect(await WebsiteAuditRepository.linkReport("p-2", "wa-1", "r-2")).toBe(
      false,
    );
    expect(await WebsiteAuditRepository.linkReport("p-1", "wa-1", "r-2")).toBe(
      false,
    );
    expect(await WebsiteAuditRepository.linkReport("p-1", "wa-1", "r-1")).toBe(
      true,
    );
    expect((await WebsiteAuditRepository.get("p-1", "wa-1"))?.reportId).toBe(
      "r-1",
    );
  });
});
