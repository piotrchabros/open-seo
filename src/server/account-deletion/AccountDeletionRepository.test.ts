import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sort } from "remeda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountDeletionRepository } from "./AccountDeletionRepository";

// Real SQL over every SQLite migration: the erase batch leans on foreign-key
// cascades, which a mocked query builder would not exercise.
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

const query = (sql: string) => state.database?.prepare(sql).all() ?? [];

beforeEach(() => {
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
    PRAGMA foreign_keys = ON;
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES
      ('alice', 'Alice', 'alice@example.com', 1, 0, 0),
      ('bob', 'Bob', 'bob@example.com', 1, 0, 0);
    INSERT INTO organization (id, name, slug, created_at) VALUES
      ('org-solo', 'Solo', 'solo', 0),
      ('org-shared', 'Shared', 'shared', 0);
    INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES
      ('m1', 'org-solo', 'alice', 'owner', 0),
      ('m2', 'org-shared', 'bob', 'owner', 0),
      ('m3', 'org-shared', 'alice', 'admin', 0);
    INSERT INTO projects (id, organization_id, name) VALUES
      ('p-solo', 'org-solo', 'Solo project'),
      ('p-shared', 'org-shared', 'Shared project');
    INSERT INTO reports (id, project_id, title, summary, html, created_by, created_by_user_id, size_bytes, share_token) VALUES
      ('r-shared', 'p-shared', 'Report', '', '', 'user', 'alice', 0, 'token');
    INSERT INTO growth_actions (id, project_id, dedupe_key, type, origin, status, title, theme, reason, steps, opportunity, effort, assignee_user_id, created_by_user_id, last_event_id, created_at, updated_at) VALUES
      ('act-shared', 'p-shared', 'k', 'content', 'user', 'open', 't', 't', 'r', '[]', 'high', 'small', 'alice', 'alice', 'ev-shared', 'now', 'now');
    INSERT INTO growth_action_events (id, action_id, to_status, actor_kind, actor_user_id, reason, created_at) VALUES
      ('ev-shared', 'act-shared', 'open', 'user', 'alice', 'kept', 'now');
    INSERT INTO content_topic_builds (id, project_id, status, grouping_mode, location_code, language_code, estimated_cost_usd, cap_usd, created_by_user_id, created_at) VALUES
      ('build-shared', 'p-shared', 'completed', 'rule', 2840, 'en', 0, 0, 'alice', 'now');
    INSERT INTO growth_analyses (id, project_id, trigger, status, created_by_user_id, created_at, estimated_cost_usd, cap_usd) VALUES
      ('analysis-shared', 'p-shared', 'manual', 'completed', 'alice', 'now', 0, 0);
    INSERT INTO content_topics (id, project_id, name, origin, recommendation, reason_key, score, created_at, updated_at) VALUES
      ('topic-shared', 'p-shared', 'Topic', 'user', 'new_page', 'not_scored', 0, 'now', 'now');
    INSERT INTO content_plan_items (id, project_id, topic_id, author_user_id, due_date, placed_by, created_at, updated_at) VALUES
      ('plan-shared', 'p-shared', 'topic-shared', 'alice', '2026-12-01', 'user', 'now', 'now');
    INSERT INTO account_deletion_requests (user_id, requested_at, delete_after) VALUES
      ('alice', '2026-11-01T00:00:00.000Z', '2026-11-15T00:00:00.000Z');
  `);
});

describe("account erasure", () => {
  it("deletes only workspaces nobody else is in, and keeps shared work unattributed", async () => {
    expect(
      await AccountDeletionRepository.listOrganizations("alice"),
    ).toMatchObject([
      { id: "org-shared", memberCount: 2 },
      { id: "org-solo", memberCount: 1 },
    ]);

    // org-shared is passed too, as if a member joined after it was listed.
    await AccountDeletionRepository.eraseUser({
      userId: "alice",
      email: "alice@example.com",
      organizationIds: ["org-solo", "org-shared"],
    });

    expect(query("SELECT id FROM user")).toEqual([{ id: "bob" }]);
    expect(query("SELECT id FROM organization")).toEqual([
      { id: "org-shared" },
    ]);
    expect(query("SELECT id FROM projects")).toEqual([{ id: "p-shared" }]);
    expect(
      query("SELECT created_by_user_id, share_token FROM reports"),
    ).toEqual([{ created_by_user_id: "gdpr-deleted-user", share_token: null }]);
    expect(
      query("SELECT assignee_user_id, created_by_user_id FROM growth_actions"),
    ).toEqual([
      { assignee_user_id: null, created_by_user_id: "gdpr-deleted-user" },
    ]);
    expect(query("SELECT actor_user_id FROM growth_action_events")).toEqual([
      { actor_user_id: "gdpr-deleted-user" },
    ]);
    expect(
      query("SELECT created_by_user_id FROM content_topic_builds"),
    ).toEqual([{ created_by_user_id: "gdpr-deleted-user" }]);
    expect(query("SELECT created_by_user_id FROM growth_analyses")).toEqual([
      { created_by_user_id: "gdpr-deleted-user" },
    ]);
    expect(query("SELECT author_user_id FROM content_plan_items")).toEqual([
      { author_user_id: null },
    ]);
    expect(query("SELECT * FROM account_deletion_requests")).toEqual([]);
  });

  it("doesn't revoke a Google account another user also connected", async () => {
    state.database?.exec(`
      INSERT INTO account (id, account_id, provider_id, user_id, updated_at) VALUES
        ('a1', 'google-shared', 'google-search-console', 'alice', 0),
        ('a2', 'google-shared', 'google-search-console', 'bob', 0),
        ('a3', 'google-own', 'google-search-console', 'alice', 0);
    `);

    const inventory = await AccountDeletionRepository.buildInventory("alice", [
      "org-solo",
    ]);

    expect(inventory.googleAccounts).toEqual([
      { providerId: "google-search-console", accountId: "google-own" },
    ]);
  });

  it("lists every registered growth job of the erased workspaces", async () => {
    state.database?.exec(`
      INSERT INTO growth_jobs (id, project_id, kind, created_at) VALUES
        ('job-solo', 'p-solo', 'promptClassification', '2026-11-01T00:00:00.000Z'),
        ('job-shared', 'p-shared', 'promptClassification', '2026-11-01T00:00:00.000Z');
    `);

    const inventory = await AccountDeletionRepository.buildInventory("alice", [
      "org-solo",
    ]);

    expect(inventory.activeGrowthJobWorkflowIds).toEqual(["job-solo"]);
  });
});
